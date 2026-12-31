import { HttpException, Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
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
  type Transacciones,
} from '../ports/output';
import { Database } from '../repositories/database';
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
    private readonly database: Database,
    @Inject(TRANSACCIONES) private readonly db: Transacciones,
    @Inject(DOCUMENTOS_STORAGE) private readonly storage: AlmacenamientoDocumentoPort,
  ) {}

  async subir(adulto: Adulto, input: SubidaDocumentoInput): Promise<DocumentoPrivado> {
    if (!puedeAccederDocumentos(adulto)) throw new ErrorDominio('permiso');
    const contenido = decodificarBase64Estricto(input.contenidoBase64);
    validarContenidoDocumento(contenido, input.contentType);
    const studentId = input.studentId ?? null;

    // Coherente con RLS (008): PSICOLOGO solo puede subir documentos asociados a un estudiante con consentimiento.
    if (adulto.rol === 'PSICOLOGO' && !studentId) throw new ErrorDominio('permiso');

    // Verifica visibilidad bajo RLS antes de escribir en MinIO para no dejar objetos huérfanos ante 403.
    if (studentId) {
      const visible = await this.db.ejecutar(({ documentos }) => documentos.estudianteVisible(studentId));
      if (!visible) throw new ErrorDominio('permiso');
    }

    // La clave opaca nunca incluye el nombre original del archivo ni datos personales del menor.
    const docId = randomUUID().toLowerCase();
    const objectKey = `inst/${this.database.institucion.toLowerCase()}/${docId}`;
    const sha256 = createHash('sha256').update(contenido).digest('hex');

    await this.storage.guardar(objectKey, contenido, input.contentType);
    try {
      return await this.db.ejecutar(({ documentos }) => documentos.registrar({
        objectKey,
        studentId,
        contentType: input.contentType,
        sizeBytes: contenido.length,
        sha256,
        uploadedBy: adulto.id,
      }));
    } catch (error) {
      // Compensación: si falla el registro en PostgreSQL, intenta borrar el objeto recién subido en MinIO.
      try {
        await this.storage.eliminar(objectKey);
      } catch {
        // Registra solo la clave opaca (sin PII ni errores crudos) para limpieza operativa posterior.
        console.error({ evento: 'MINIO_OBJETO_HUERFANO', objectKey, resultado: 'LIMPIEZA_FALLIDA' });
      }
      if (error instanceof DatabaseError && error.code === '23505') {
        throw new ErrorDominio('conflicto');
      }
      throw error;
    }
  }

  async listar(adulto: Adulto, studentId?: string): Promise<DocumentoPrivado[]> {
    if (!puedeAccederDocumentos(adulto)) throw new ErrorDominio('permiso');
    return this.db.ejecutar(({ documentos }) => documentos.listar(studentId));
  }

  async descargar(adulto: Adulto, id: string): Promise<DescargaDocumento> {
    if (!puedeAccederDocumentos(adulto)) throw new ErrorDominio('permiso');
    const doc = await this.db.ejecutar(({ documentos }) => documentos.buscar(id));
    // Devuelve 404 indistinguible para documentos inexistentes o pertenecientes a otra institución.
    if (!doc) throw new ErrorDominio('ausente');
    const contenido = await this.storage.leer(doc.objectKey);
    if (!contenido) throw new ErrorDominio('ausente');
    return {
      id: doc.id,
      contentType: doc.contentType,
      filename: `${doc.id}.${extensiones[doc.contentType]}`,
      contenido,
    };
  }
}
