import { HttpException, Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DatabaseError } from 'pg';
import {
  TAMANO_MAXIMO_DOCUMENTO,
  tiposDocumentoPermitidos,
  type Adulto,
  type DocumentoPrivado,
  type TipoDocumento,
} from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import {
  DOCUMENTOS_STORAGE,
  TRANSACCIONES,
  type AlmacenamientoDocumentoPort,
  type DocumentosRepository,
  type Transacciones,
} from '../ports/output';
import { validarZipXlsx } from './zip-validator';

const tiposPermitidos = new Set<string>(tiposDocumentoPermitidos);
// Patrón plano sin grupos anidados para evitar desbordamiento de pila en V8 con archivos grandes.
const BASE64_CHARS_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });

const extensiones: Record<TipoDocumento, string> = {
  'application/pdf': 'pdf',
  'text/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

// OH-43: exclusivo para DECE_INCLUSION (no amplía el alcance de HISTORIAL del aviso 1.1.0 para PSICOLOGO).
function puedeAccederDocumentos(adulto: Adulto): boolean {
  return adulto.rol === 'DECE_INCLUSION';
}

async function exigirHistorial(documentos: DocumentosRepository, studentId: string) {
  if (!await documentos.historialVigente(studentId)) throw new ErrorDominio('permiso');
}

// Detecta firmas binarias comunes de audio/video (MP3 ID3/MPEG, WAV/RIFF, FLAC, OGG, WebM/MKV, MP4/M4A)
// para bloquear grabaciones de crisis incluso si llegan renombradas o declaradas como PDF/CSV/XLSX.
function esFirmaAudioOVideo(buf: Buffer): boolean {
  if (buf.length >= 3 && buf.subarray(0, 3).toString('ascii') === 'ID3') return true;
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] === 0xfb || buf[1] === 0xf3 || buf[1] === 0xf2)) return true;
  if (buf.length >= 4) {
    const ascii4 = buf.subarray(0, 4).toString('ascii');
    if (ascii4 === 'RIFF' || ascii4 === 'fLaC' || ascii4 === 'OggS') return true;
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
  }
  if (buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp') return true;
  return false;
}

export function decodificarBase64Estricto(contenidoBase64: string, maxBytes = TAMANO_MAXIMO_DOCUMENTO): Buffer {
  const limpio = contenidoBase64.trim();
  if (!limpio || limpio.length % 4 !== 0) throw new ErrorDominio('datos');
  const padding = limpio.endsWith('==') ? 2 : limpio.endsWith('=') ? 1 : 0;
  // Evalúa el tamaño decodificado antes del regex y de reservar el Buffer.
  const estimado = Math.floor((limpio.length * 3) / 4) - padding;
  if (estimado <= 0) throw new ErrorDominio('datos');
  if (estimado > maxBytes) throw new HttpException('Archivo excesivo', 413);
  if (!BASE64_CHARS_RE.test(limpio)) throw new ErrorDominio('datos');
  const buffer = Buffer.from(limpio, 'base64');
  if (buffer.length === 0) throw new ErrorDominio('datos');
  if (buffer.length > maxBytes) throw new HttpException('Archivo excesivo', 413);
  return buffer;
}

export function validarContenidoDocumento(contenido: Buffer, contentType: TipoDocumento): void {
  if (!tiposPermitidos.has(contentType)) throw new ErrorDominio('datos');
  if (contenido.length === 0) throw new ErrorDominio('datos');
  if (contenido.length > TAMANO_MAXIMO_DOCUMENTO) throw new HttpException('Archivo excesivo', 413);
  if (esFirmaAudioOVideo(contenido)) throw new ErrorDominio('datos');

  if (contentType === 'application/pdf') {
    // Exige cabecera %PDF-x.y y marcador %%EOF al final para rechazar archivos truncados (p. ej. solo "%PDF-").
    const cabecera = contenido.subarray(0, 8).toString('ascii');
    const cola = contenido.subarray(Math.max(0, contenido.length - 1024)).toString('ascii');
    if (contenido.length < 16 || !/^%PDF-[12]\.\d/.test(cabecera) || !cola.includes('%%EOF')) {
      throw new ErrorDominio('datos');
    }
    return;
  }
  if (contentType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    // Valida directorio central, límites de descompresión real (anti zip-bomb), macros y multimedia embebida.
    validarZipXlsx(contenido);
    return;
  }
  // text/csv: UTF-8 válido, sin bytes NUL ni cabeceras binarias de PDF/ZIP.
  if (contenido.includes(0x00)) throw new ErrorDominio('datos');
  if (contenido.length >= 5 && contenido.subarray(0, 5).toString('ascii') === '%PDF-') throw new ErrorDominio('datos');
  if (contenido.length >= 4 && contenido[0] === 0x50 && contenido[1] === 0x4b
    && contenido[2] === 0x03 && contenido[3] === 0x04) {
    throw new ErrorDominio('datos');
  }
  try {
    utf8Fatal.decode(contenido);
  } catch {
    throw new ErrorDominio('datos');
  }
}

export interface SubidaDocumentoInput {
  studentId?: string;
  contentType: TipoDocumento;
  contenidoBase64: string;
}

export interface DescargaDocumento {
  id: string;
  contentType: TipoDocumento;
  filename: string;
  contenido: Buffer;
}

@Injectable()
export class DocumentosService {
  constructor(
    @Inject(TRANSACCIONES) private readonly db: Transacciones,
    @Inject(DOCUMENTOS_STORAGE) private readonly storage: AlmacenamientoDocumentoPort,
  ) {}

  async subir(adulto: Adulto, input: SubidaDocumentoInput): Promise<DocumentoPrivado> {
    if (!puedeAccederDocumentos(adulto)) throw new ErrorDominio('permiso');
    const studentId = input.studentId ?? null;
    const contenido = decodificarBase64Estricto(input.contenidoBase64);
    validarContenidoDocumento(contenido, input.contentType);
    const sha256 = createHash('sha256').update(contenido).digest('hex');
    const objectKey = await this.db.ejecutar(async ({ documentos }) => {
      if (studentId !== null) await exigirHistorial(documentos, studentId);
      // Recuperar como máximo una reserva abandonada de esta institución por carga.
      const pendiente = await documentos.tomarCargaVencida();
      if (pendiente) await this.storage.eliminar(pendiente);
      return documentos.reservarCarga();
    });

    try {
      // No mantener una transacción abierta durante el PUT. La familia puede retirar el permiso.
      await this.storage.guardar(objectKey, contenido, input.contentType);
      return await this.db.ejecutar(async ({ perfiles, documentos }) => {
        if (!await documentos.tomarCarga(objectKey)) throw new ErrorDominio('indisponible');
        if (studentId !== null) {
          // Mismo FOR UPDATE que el retiro. Leer en otra sentencia tras tomar el bloqueo
          // permite ver un retiro ya confirmado aunque hayamos esperado por la fila.
          if (!await perfiles.bloquear(studentId)) throw new ErrorDominio('permiso');
          await exigirHistorial(documentos, studentId);
        }
        return documentos.registrar({
          objectKey, studentId, contentType: input.contentType,
          sizeBytes: contenido.length, sha256, uploadedBy: adulto.id,
        });
      });
    } catch (error) {
      // Un PUT sin respuesta también puede haber creado el objeto.
      await this.compensar(objectKey);
      if (error instanceof DatabaseError && error.code === '42501') throw new ErrorDominio('permiso');
      if (error instanceof DatabaseError && error.code === '23505') {
        throw new ErrorDominio('conflicto');
      }
      throw error;
    }
  }

  private async compensar(objectKey: string) {
    // Si se perdió la respuesta del COMMIT y la reserva ya se consumió, el objeto
    // pertenece a un documento confirmado. Nunca borrarlo en ese caso.
    for (let intento = 0; intento < 3; intento++) {
      try {
        await this.db.ejecutar(async ({ documentos }) => {
          if (await documentos.tomarCarga(objectKey)) await this.storage.eliminar(objectKey);
        });
        return;
      } catch {
        // ROLLBACK conserva la reserva. El adaptador acepta 404 en DELETE repetidos.
      }
    }
    console.error({ evento: 'MINIO_LIMPIEZA_PENDIENTE' });
    throw new ErrorDominio('indisponible');
  }

  async listar(adulto: Adulto, studentId?: string): Promise<DocumentoPrivado[]> {
    if (!puedeAccederDocumentos(adulto)) throw new ErrorDominio('permiso');
    return this.db.ejecutar(async ({ documentos }) => {
      if (studentId !== undefined) await exigirHistorial(documentos, studentId);
      // La política restrictiva de private_documents filtra también el listado general.
      return documentos.listar(studentId);
    });
  }

  async descargar(adulto: Adulto, id: string): Promise<DescargaDocumento> {
    if (!puedeAccederDocumentos(adulto)) throw new ErrorDominio('permiso');
    const doc = await this.db.ejecutar(({ documentos }) => documentos.buscar(id));
    // RLS oculta por igual documentos ajenos, inexistentes y sin HISTORIAL vigente.
    if (!doc) throw new ErrorDominio('ausente');
    const contenido = await this.storage.leer(doc.objectKey);
    if (!contenido) throw new ErrorDominio('ausente');
    // No entregar bytes si la familia retiró el permiso durante la lectura de MinIO.
    const { studentId } = doc;
    if (studentId !== null && !await this.db.ejecutar(({ documentos }) => documentos.historialVigente(studentId))) {
      throw new ErrorDominio('ausente');
    }
    return {
      id: doc.id,
      contentType: doc.contentType,
      filename: `${doc.id}.${extensiones[doc.contentType]}`,
      contenido,
    };
  }
}
