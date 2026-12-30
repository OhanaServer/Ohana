import { Injectable } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { TAMANO_MAXIMO_DOCUMENTO, type TipoDocumento } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import type { AlmacenamientoDocumentoPort } from '../ports/output';

export interface MinioConfig {
  endpoint: string;
  port: number;
  useSsl: boolean;
  accessKey: string;
  secretKey: string;
  bucket: string;
  region: string;
  timeoutMs: number;
  sseS3: boolean;
}

// Restringe los nombres de bucket al formato estándar S3 (minúsculas, números, puntos y guiones).
const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
// Fuerza claves opacas `inst/<institution_id>/<doc_uuid>` para impedir traversal o PII en la ruta del objeto.
const CLAVE_OPACA_RE = /^inst\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIMEOUT_MS_DEFECTO = 8000;

function parsearEnteroPositivo(valor: string | undefined, defecto: number): number {
  if (!valor || !/^[1-9]\d*$/.test(valor.trim())) return defecto;
  const parsed = Number(valor.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : defecto;
}

export function configurarMinio(env: NodeJS.ProcessEnv = process.env): MinioConfig {
  const endpointRaw = (env.MINIO_ENDPOINT ?? '127.0.0.1').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const useSsl = (env.MINIO_USE_SSL ?? 'false').trim().toLowerCase() === 'true';
  const port = parsearEnteroPositivo(env.MINIO_PORT, useSsl ? 443 : 9000);
  // Principio de privilegio mínimo: exige credenciales dedicadas acotadas al bucket; nunca cae a MINIO_ROOT_*.
  const accessKey = (env.MINIO_ACCESS_KEY ?? '').trim();
  const secretKey = (env.MINIO_SECRET_KEY ?? '').trim();
  const bucket = (env.MINIO_BUCKET ?? 'ohana-private-docs').trim().toLowerCase();
  const region = (env.MINIO_REGION ?? 'us-east-1').trim() || 'us-east-1';
  const timeoutMs = parsearEnteroPositivo(env.MINIO_TIMEOUT_MS, TIMEOUT_MS_DEFECTO);
  // Desactivado por defecto porque docker-compose ya aplica cifrado automático en el servidor (MINIO_KMS_AUTO_ENCRYPTION=on).
  const sseS3 = (env.MINIO_SSE_S3 ?? 'false').trim().toLowerCase() === 'true';
  return { endpoint: endpointRaw, port, useSsl, accessKey, secretKey, bucket, region, timeoutMs, sseS3 };
}

function sha256Hex(datos: Buffer | string): string {
  return createHash('sha256').update(datos).digest('hex');
}

function hmac(clave: Buffer | string, dato: string): Buffer {
  return createHmac('sha256', clave).update(dato, 'utf8').digest();
}

// Codificación RFC 3986 por segmento requerida por la CanonicalURI de AWS SigV4.
function codificarSegmentosRuta(ruta: string): string {
  return ruta
    .split('/')
    .map(segmento => encodeURIComponent(segmento).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()))
    .join('/');
}

function formatoFechaAmz(ahora: Date): { amzDate: string; dateStamp: string } {
  const iso = ahora.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

export interface FirmaS3Params {
  method: 'HEAD' | 'PUT' | 'GET' | 'DELETE';
  url: URL;
  region: string;
  accessKey: string;
  secretKey: string;
  body?: Buffer;
  extraHeaders?: Record<string, string>;
  ahora?: Date;
}

// Firma AWS Signature v4 para S3/MinIO sin dependencias externas ni URLs prefirmadas públicas.
export function firmarSolicitudS3(params: FirmaS3Params): Record<string, string> {
  const { method, url, region, accessKey, secretKey, body = Buffer.alloc(0), extraHeaders = {}, ahora = new Date() } = params;
  const { amzDate, dateStamp } = formatoFechaAmz(ahora);
  const payloadHash = sha256Hex(body);
  // Ordenar cabeceras en minúsculas garantiza que la firma coincida con lo que calcula MinIO.
  const headersNormalizados = new Map<string, string>();
  headersNormalizados.set('host', url.host);
  headersNormalizados.set('x-amz-content-sha256', payloadHash);
  headersNormalizados.set('x-amz-date', amzDate);
  for (const [k, v] of Object.entries(extraHeaders)) {
    headersNormalizados.set(k.toLowerCase(), v.trim().replace(/\s+/g, ' '));
  }
  const clavesOrdenadas = [...headersNormalizados.keys()].sort();
  const canonicalHeaders = clavesOrdenadas.map(k => `${k}:${headersNormalizados.get(k) ?? ''}\n`).join('');
  const signedHeaders = clavesOrdenadas.join(';');
  const canonicalUri = codificarSegmentosRuta(url.pathname);
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

  // Derivación estándar de la clave de firma por fecha, región y servicio s3.
  const kDate = hmac('AWS4' + secretKey, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const resultado: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  for (const [k, v] of Object.entries(extraHeaders)) resultado[k] = v;
  return resultado;
}

export function validarClaveOpaca(clave: string): void {
  if (!CLAVE_OPACA_RE.test(clave)) throw new ErrorDominio('datos');
}

// Adaptador compatible con MinIO/S3 (path-style) sobre fetch nativo y SigV4.
// No expone URLs públicas ni incluye credenciales o cuerpos en errores.
@Injectable()
export class MinioS3Adapter implements AlmacenamientoDocumentoPort {
  private bucketVerificado = false;

  constructor(private readonly config: MinioConfig = configurarMinio()) {}

  // Se valida al operar (y no en el constructor) para permitir iniciar la API sin MinIO en pruebas unitarias/ABC.
  private exigirConfiguracion(): void {
    if (!this.config.accessKey || !this.config.secretKey || !BUCKET_RE.test(this.config.bucket)) {
      throw new ErrorDominio('indisponible');
    }
    if (!this.config.endpoint || this.config.endpoint.includes('/')) {
      throw new ErrorDominio('indisponible');
    }
  }

  private urlPara(clave?: string): URL {
    const esquema = this.config.useSsl ? 'https' : 'http';
    // Evita duplicar puerto si ya vino incluido en MINIO_ENDPOINT o si es el puerto estándar del esquema.
    const puertoOmitido = (this.config.useSsl && this.config.port === 443)
      || (!this.config.useSsl && this.config.port === 9000 && this.config.endpoint.includes(':'))
      || (!this.config.useSsl && this.config.port === 80);
    const hostPort = puertoOmitido ? this.config.endpoint : `${this.config.endpoint}:${this.config.port}`;
    const ruta = clave ? `/${this.config.bucket}/${clave}` : `/${this.config.bucket}`;
    try {
      return new URL(`${esquema}://${hostPort}${ruta}`);
    } catch {
      throw new ErrorDominio('indisponible');
    }
  }

  private async enviar(
    method: 'HEAD' | 'PUT' | 'GET' | 'DELETE',
    url: URL,
    body?: Buffer,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    const headers = firmarSolicitudS3({
      method,
      url,
      region: this.config.region,
      accessKey: this.config.accessKey,
      secretKey: this.config.secretKey,
      body,
      extraHeaders,
    });
    try {
      return await fetch(url, {
        method,
        headers,
        body: body ? new Uint8Array(body) : undefined,
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch {
      throw new ErrorDominio('indisponible');
    }
  }

  // Comprueba o crea el bucket una sola vez de forma perezosa y sin políticas de lectura pública.
  private async asegurarBucket(): Promise<void> {
    if (this.bucketVerificado) return;
    const url = this.urlPara();
    const head = await this.enviar('HEAD', url);
    if (head.ok) {
      this.bucketVerificado = true;
      return;
    }
    await head.body?.cancel().catch(() => undefined);
    if (head.status !== 404) throw new ErrorDominio('indisponible');
    // 409 (BucketAlreadyOwnedByYou) es seguro ante creaciones simultáneas desde dos instancias.
    const creacion = await this.enviar('PUT', url);
    await creacion.body?.cancel().catch(() => undefined);
    if (!creacion.ok && creacion.status !== 409) throw new ErrorDominio('indisponible');
    this.bucketVerificado = true;
  }

  async guardar(clave: string, contenido: Buffer, contentType: TipoDocumento): Promise<void> {
    this.exigirConfiguracion();
    validarClaveOpaca(clave);
    await this.asegurarBucket();
    const extraHeaders: Record<string, string> = { 'Content-Type': contentType };
    if (this.config.sseS3) extraHeaders['x-amz-server-side-encryption'] = 'AES256';
    const res = await this.enviar('PUT', this.urlPara(clave), contenido, extraHeaders);
    await res.body?.cancel().catch(() => undefined);
    if (!res.ok) throw new ErrorDominio('indisponible');
  }

  async leer(clave: string): Promise<Buffer | undefined> {
    this.exigirConfiguracion();
    validarClaveOpaca(clave);
    const res = await this.enviar('GET', this.urlPara(clave));
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      return undefined;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new ErrorDominio('indisponible');
    }
    const contentLength = res.headers.get('content-length');
    if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > TAMANO_MAXIMO_DOCUMENTO) {
      await res.body?.cancel().catch(() => undefined);
      throw new ErrorDominio('indisponible');
    }
    if (!res.body) return Buffer.alloc(0);
    const reader = res.body.getReader();
    const trozos: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > TAMANO_MAXIMO_DOCUMENTO) {
          await reader.cancel().catch(() => undefined);
          throw new ErrorDominio('indisponible');
        }
        trozos.push(Buffer.from(value));
      }
      return Buffer.concat(trozos, total);
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      if (error instanceof ErrorDominio) throw error;
      throw new ErrorDominio('indisponible');
    }
  }

  async eliminar(clave: string): Promise<void> {
    this.exigirConfiguracion();
    validarClaveOpaca(clave);
    const res = await this.enviar('DELETE', this.urlPara(clave));
    await res.body?.cancel().catch(() => undefined);
    if (!res.ok && res.status !== 404) throw new ErrorDominio('indisponible');
  }
}
