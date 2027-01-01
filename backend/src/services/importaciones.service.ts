import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DatabaseError } from 'pg';
import { z } from 'zod';
import type {
  Adulto,
  ErrorFilaImportacion,
  ResultadoImportacion,
  TipoImportacion,
  VistaPreviaImportacion,
} from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import { TRANSACCIONES, type ImportacionesRepository, type Transacciones } from '../ports/output';
import { decodificarBase64Estricto } from './documentos.service';
import {
  leerFilasImportacion,
  mapeadorCanonicoPorDefecto,
  type FilaMapeada,
  type MapeadorColumnas,
} from './importacion-parser';
import { normalizarTextoComparacion } from './importacion-texto';

const CLAVE_EXTERNA_RE = /^[\p{L}\p{N}_.:-]+$/u;
const ALIAS_RE = /^[\p{L}\p{M} -]+$/u;
const UUID_V4 = z.uuidv4().toLowerCase();

export interface EntradaImportacion {
  formato: TipoImportacion;
  contenidoBase64: string;
}

interface FilaValidada {
  claveExterna: string;
  alias: string;
  edad: number;
  courseId: string;
  familiaId: string | null;
}

interface EvaluacionImportacion {
  vistaPrevia: VistaPreviaImportacion;
  validas: FilaValidada[];
}

export async function evaluarImportacion(
  filas: FilaMapeada[],
  repo: Pick<ImportacionesRepository, 'cursosPorNombre' | 'clavesExistentes' | 'familiasExistentes'>,
): Promise<EvaluacionImportacion> {
  const cursos = await repo.cursosPorNombre();
  const clavesCandidatas = [...new Set(filas.map(f => f.claveExterna.trim()).filter(Boolean))];
  const yaEnBd = await repo.clavesExistentes(clavesCandidatas);
  const familiasCandidatas = [...new Set(
    filas
      .map(f => f.familiaIdTexto.trim().toLowerCase())
      .filter(id => UUID_V4.safeParse(id).success),
  )];
  const familiasValidas = familiasCandidatas.length > 0
    ? await repo.familiasExistentes(familiasCandidatas)
    : new Set<string>();

  const errores: ErrorFilaImportacion[] = [];
  const validas: FilaValidada[] = [];
  const vistasEnArchivo = new Set<string>();
  let duplicadasEnArchivo = 0;
  let yaRegistradas = 0;
  let invalidas = 0;

  for (const fila of filas) {
    const erroresFila: ErrorFilaImportacion[] = [];
    const claveExterna = fila.claveExterna.trim();
    const alias = fila.alias.trim().replace(/\s+/g, ' ');
    const edadTexto = fila.edadTexto.trim();
    const cursoTexto = fila.cursoNombre.trim();
    const familiaTexto = fila.familiaIdTexto.trim().toLowerCase();

    if (!claveExterna || claveExterna.length > 120 || !CLAVE_EXTERNA_RE.test(claveExterna)) {
      erroresFila.push({
        fila: fila.fila,
        campo: 'claveExterna',
        codigo: 'CLAVE_INVALIDA',
        mensaje: 'La clave externa es obligatoria y admite letras, números, guiones, puntos o dos puntos (máx. 120).',
      });
    } else if (vistasEnArchivo.has(claveExterna)) {
      duplicadasEnArchivo++;
      erroresFila.push({
        fila: fila.fila,
        campo: 'claveExterna',
        codigo: 'DUPLICADA_EN_ARCHIVO',
        mensaje: 'La clave externa está repetida dentro del archivo.',
      });
    } else {
      vistasEnArchivo.add(claveExterna);
      if (yaEnBd.has(claveExterna)) {
        yaRegistradas++;
        erroresFila.push({
          fila: fila.fila,
          campo: 'claveExterna',
          codigo: 'YA_REGISTRADA',
          mensaje: 'La clave externa ya existe en esta institución.',
        });
      }
    }

    if (!alias || alias.length > 40 || !ALIAS_RE.test(alias)) {
      erroresFila.push({
        fila: fila.fila,
        campo: 'alias',
        codigo: 'ALIAS_INVALIDO',
        mensaje: 'El alias es obligatorio y admite letras, espacios o guiones (máx. 40).',
      });
    }

    const edadEsEntero = /^[0-9]+$/.test(edadTexto);
    const edad = edadEsEntero ? Number(edadTexto) : Number.NaN;
    // Alineado con el contrato v1 de perfiles (/ninos y /ninos/{id}: entero de 3 a 8 años).
    if (!edadEsEntero || !Number.isInteger(edad) || edad < 3 || edad > 8) {
      erroresFila.push({
        fila: fila.fila,
        campo: 'edad',
        codigo: 'EDAD_INVALIDA',
        mensaje: 'La edad debe ser un entero entre 3 y 8 años.',
      });
    }

    const courseId = cursoTexto ? cursos.get(normalizarTextoComparacion(cursoTexto)) : undefined;
    if (courseId === null) {
      erroresFila.push({
        fila: fila.fila,
        campo: 'cursoNombre',
        codigo: 'CURSO_AMBIGUO',
        mensaje: 'El curso o grado coincide con más de un registro en la institución.',
      });
    } else if (!courseId) {
      erroresFila.push({
        fila: fila.fila,
        campo: 'cursoNombre',
        codigo: 'CURSO_INVALIDO',
        mensaje: 'El curso o grado no existe en la institución.',
      });
    }

    let familiaId: string | null = null;
    if (familiaTexto !== '') {
      if (!UUID_V4.safeParse(familiaTexto).success) {
        erroresFila.push({
          fila: fila.fila,
          campo: 'familiaId',
          codigo: 'FAMILIA_INVALIDA',
          mensaje: 'El identificador de familia debe ser un UUID v4 válido o dejarse vacío.',
        });
      } else if (!familiasValidas.has(familiaTexto)) {
        erroresFila.push({
          fila: fila.fila,
          campo: 'familiaId',
          codigo: 'FAMILIA_NO_ENCONTRADA',
          mensaje: 'La familia o representante no existe en la institución.',
        });
      } else {
        familiaId = familiaTexto;
      }
    }

    if (erroresFila.length > 0) {
      invalidas++;
      errores.push(...erroresFila);
    } else if (courseId) {
      validas.push({ claveExterna, alias, edad, courseId, familiaId });
    }
  }

  return {
    vistaPrevia: {
      totalFilas: filas.length,
      validas: validas.length,
      invalidas,
      duplicadasEnArchivo,
      yaRegistradas,
      errores,
    },
    validas,
  };
}

@Injectable()
export class ImportacionesService {
  private readonly mapeador: MapeadorColumnas = mapeadorCanonicoPorDefecto;

  constructor(@Inject(TRANSACCIONES) private readonly db: Transacciones) {}

  private exigirDece(adulto: Adulto): void {
    if (adulto.rol !== 'DECE_INCLUSION') throw new ErrorDominio('permiso');
  }

  // Solo ejecuta SELECT dentro de la transacción: reporta errores por fila sin escribir registros.
  async previsualizar(adulto: Adulto, entrada: EntradaImportacion): Promise<VistaPreviaImportacion> {
    this.exigirDece(adulto);
    const contenido = decodificarBase64Estricto(entrada.contenidoBase64);
    const filas = await leerFilasImportacion(contenido, entrada.formato, this.mapeador);
    return this.db.ejecutar(async ({ importaciones }) => (await evaluarImportacion(filas, importaciones)).vistaPrevia);
  }

  async confirmar(
    adulto: Adulto,
    idempotencyKey: string,
    entrada: EntradaImportacion,
  ): Promise<ResultadoImportacion> {
    this.exigirDece(adulto);
    const contenido = decodificarBase64Estricto(entrada.contenidoBase64);
    const contentSha256 = createHash('sha256').update(contenido).digest('hex');
    const filas = await leerFilasImportacion(contenido, entrada.formato, this.mapeador);

    return this.db.ejecutar(async ({ importaciones }) => {
      // Misma Idempotency-Key + mismo SHA-256 responde reintento sin duplicar; payload distinto devuelve 409.
      const existente = await importaciones.buscarLote(idempotencyKey);
      if (existente) {
        if (existente.contentSha256 !== contentSha256) throw new ErrorDominio('conflicto');
        return {
          importId: existente.id,
          reintento: true,
          aceptados: 0,
          yaRegistrados: existente.acceptedCount,
        };
      }

      const evaluacion = await evaluarImportacion(filas, importaciones);
      if (evaluacion.vistaPrevia.totalFilas === 0) throw new ErrorDominio('datos');
      // Todo-o-nada: si hay errores se aborta antes de crear el lote; claves ya existentes con otra llave dan 409.
      if (evaluacion.vistaPrevia.invalidas > 0) {
        const soloYaRegistradas = evaluacion.vistaPrevia.errores.every(e => e.codigo === 'YA_REGISTRADA');
        throw new ErrorDominio(soloYaRegistradas ? 'conflicto' : 'riesgo');
      }

      const lote = await importaciones.crearLote(
        idempotencyKey,
        contentSha256,
        adulto.id,
        evaluacion.validas.length,
      );
      // Si otra transacción insertó la misma Idempotency-Key al mismo tiempo (ON CONFLICT DO NOTHING),
      // relee el lote para mantener la respuesta idempotente.
      if (!lote) {
        const concurrente = await importaciones.buscarLote(idempotencyKey);
        if (!concurrente || concurrente.contentSha256 !== contentSha256) throw new ErrorDominio('conflicto');
        return {
          importId: concurrente.id,
          reintento: true,
          aceptados: 0,
          yaRegistrados: concurrente.acceptedCount,
        };
      }

      try {
        for (const fila of evaluacion.validas) {
          await importaciones.insertarEstudianteImportado({
            importId: lote.id,
            claveExterna: fila.claveExterna,
            alias: fila.alias,
            edad: fila.edad,
            courseId: fila.courseId,
            familiaId: fila.familiaId,
          });
        }
      } catch (error) {
        // Dos confirmaciones concurrentes con distinta Idempotency-Key y la misma claveExterna
        // colisionan en UNIQUE (institution_id, external_key); devolvemos 409 en vez de 500.
        if (error instanceof DatabaseError && error.code === '23505') {
          throw new ErrorDominio('conflicto');
        }
        throw error;
      }

      return {
        importId: lote.id,
        reintento: false,
        aceptados: evaluacion.validas.length,
        yaRegistrados: 0,
      };
    });
  }
}
