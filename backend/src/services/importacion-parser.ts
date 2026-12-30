import ExcelJS from 'exceljs';
import type { TipoImportacion } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import { validarContenidoDocumento } from './documentos.service';

// Tope de filas por lote para acotar memoria y tiempo de validación (también mitiga hojas XLSX infladas).
export const MAX_FILAS_IMPORTACION = 5000;
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });

export type FilaCruda = Record<string, string>;

export interface FilaMapeada {
  fila: number;
  claveExterna: string;
  alias: string;
  edadTexto: string;
  cursoNombre: string;
  familiaIdTexto: string;
}

// Puerto desacoplado de mapeo: al recibir la plantilla real de la escuela solo se reemplaza esta implementación.
export interface MapeadorColumnas {
  readonly columnasRequeridas: readonly string[];
  readonly columnasOpcionales: readonly string[];
  mapear(fila: number, cruda: FilaCruda): FilaMapeada;
}

// Elimina BOM, tildes (NFD) y espacios repetidos para comparar cursos sin sensibilidad a mayúsculas ni acentos.
// Nota: la normalización NFD también convierte `ñ` en `n`.
export function normalizarTextoComparacion(texto: string): string {
  return texto
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// Compacta guiones, guiones bajos y espacios para aceptar variantes como `clave_externa` o `Clave Externa`.
export function normalizarEncabezado(texto: string): string {
  return normalizarTextoComparacion(texto).replace(/[_\-\s]+/g, '');
}

// Mapeador sintético provisional hasta recibir el Excel/CSV real del colegio.
export const mapeadorCanonicoPorDefecto: MapeadorColumnas = {
  columnasRequeridas: ['claveexterna', 'alias', 'edad', 'cursonombre'],
  columnasOpcionales: ['familiaid'],
  mapear(fila, cruda) {
    return {
      fila,
      claveExterna: cruda.claveexterna ?? '',
      alias: cruda.alias ?? '',
      edadTexto: cruda.edad ?? '',
      cursoNombre: cruda.cursonombre ?? '',
      familiaIdTexto: cruda.familiaid ?? '',
    };
  },
};

interface FilaTabular {
  fila: number;
  valores: string[];
}

function detectarDelimitadorCsv(texto: string): ',' | ';' {
  let comas = 0;
  let puntosYComa = 0;
  let enComillas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (ch === '"') {
      if (enComillas && texto[i + 1] === '"') {
        i++;
      } else {
        enComillas = !enComillas;
      }
      continue;
    }
    if (!enComillas && (ch === '\n' || ch === '\r')) break;
    if (!enComillas && ch === ',') comas++;
    if (!enComillas && ch === ';') puntosYComa++;
  }
  return puntosYComa > comas ? ';' : ',';
}

export function parsearCsv(contenido: Buffer): FilaTabular[] {
  validarContenidoDocumento(contenido, 'text/csv');
  let texto: string;
  try {
    texto = utf8Fatal.decode(contenido).replace(/^\uFEFF/, '');
  } catch {
    throw new ErrorDominio('datos');
  }
  if (texto.trim() === '') throw new ErrorDominio('datos');

  const delimitador = detectarDelimitadorCsv(texto);
  const filas: FilaTabular[] = [];
  let campos: string[] = [];
  let actual = '';
  let enComillas = false;
  let inicioLinea = 1;
  let linea = 1;

  const cerrarFila = () => {
    campos.push(actual);
    actual = '';
    const vacia = campos.every(c => c.trim() === '');
    if (!vacia) {
      if (filas.length > MAX_FILAS_IMPORTACION) throw new ErrorDominio('datos');
      filas.push({ fila: inicioLinea, valores: campos });
    }
    campos = [];
    inicioLinea = linea;
  };

  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i] ?? '';
    if (enComillas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') {
          actual += '"';
          i++;
        } else {
          enComillas = false;
        }
      } else {
        if (ch === '\n') linea++;
        actual += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (actual.length > 0) throw new ErrorDominio('datos');
      enComillas = true;
    } else if (ch === delimitador) {
      campos.push(actual);
      actual = '';
    } else if (ch === '\r') {
      if (texto[i + 1] === '\n') i++;
      linea++;
      cerrarFila();
    } else if (ch === '\n') {
      linea++;
      cerrarFila();
    } else {
      actual += ch;
    }
  }

  if (enComillas) throw new ErrorDominio('datos');
  if (actual.length > 0 || campos.length > 0) cerrarFila();
  return filas;
}

function valorCeldaATexto(valor: ExcelJS.CellValue): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'string') return valor.trim();
  if (typeof valor === 'number' || typeof valor === 'boolean') return String(valor);
  if (valor instanceof Date) return valor.toISOString();
  if (typeof valor === 'object') {
    if ('richText' in valor && Array.isArray(valor.richText)) {
      return valor.richText.map(parte => parte.text).join('').trim();
    }
    if ('result' in valor && valor.result !== undefined && valor.result !== null) {
      return valorCeldaATexto(valor.result);
    }
    if ('text' in valor && typeof valor.text === 'string') return valor.text.trim();
  }
  return '';
}

export async function parsearXlsx(contenido: Buffer): Promise<FilaTabular[]> {
  validarContenidoDocumento(
    contenido,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  const workbook = new ExcelJS.Workbook();
  // En memoria (sin extraer a disco); slice evita pasar vistas compartidas o Buffer<ArrayBufferLike> incompatible con TS 5.9.
  const arrayBuffer = contenido.buffer.slice(
    contenido.byteOffset,
    contenido.byteOffset + contenido.byteLength,
  );
  try {
    await workbook.xlsx.load(arrayBuffer as ArrayBuffer);
  } catch {
    throw new ErrorDominio('datos');
  }
  const hoja = workbook.worksheets[0];
  if (!hoja) throw new ErrorDominio('datos');

  const filas: FilaTabular[] = [];
  let maxCol = 0;
  hoja.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (filas.length > MAX_FILAS_IMPORTACION) throw new ErrorDominio('datos');
    const valores: string[] = [];
    const totalCols = Math.max(maxCol, row.cellCount);
    for (let c = 1; c <= totalCols; c++) {
      valores.push(valorCeldaATexto(row.getCell(c).value));
    }
    if (valores.every(v => v.trim() === '')) return;
    if (filas.length === 0) maxCol = valores.length;
    filas.push({ fila: rowNumber, valores });
  });
  return filas;
}

export async function leerFilasImportacion(
  contenido: Buffer,
  formato: TipoImportacion,
  mapeador: MapeadorColumnas = mapeadorCanonicoPorDefecto,
): Promise<FilaMapeada[]> {
  const tabla = formato === 'XLSX' ? await parsearXlsx(contenido) : parsearCsv(contenido);
  const [encabezado, ...datos] = tabla;
  if (!encabezado) throw new ErrorDominio('datos');

  const columnas = encabezado.valores.map(normalizarEncabezado);
  const indices = new Map<string, number>();
  for (let i = 0; i < columnas.length; i++) {
    const col = columnas[i];
    if (!col) continue;
    // Encabezados duplicados hacen ambiguo el mapeo.
    if (indices.has(col)) throw new ErrorDominio('datos');
    indices.set(col, i);
  }

  for (const requerida of mapeador.columnasRequeridas) {
    if (!indices.has(requerida)) throw new ErrorDominio('datos');
  }

  return datos.map(({ fila, valores }) => {
    const cruda: FilaCruda = {};
    for (const [nombre, idx] of indices.entries()) {
      cruda[nombre] = (valores[idx] ?? '').trim();
    }
    return mapeador.mapear(fila, cruda);
  });
}
