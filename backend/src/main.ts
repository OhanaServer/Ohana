import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppModule } from './app.module';
import { esPostVoz } from './controllers/http';

// Mantiene 100 KiB en rutas estándar (p. ej. /crisis y /analisis) y amplía solo en rutas de carga
// de documentos/importaciones para alojar hasta 5 MiB binarios codificados en base64 (~6,67 MiB + JSON).
const LIMITE_JSON_ESTANDAR = 100 * 1024;
const LIMITE_JSON_ARCHIVOS = 7 * 1024 * 1024;
const RUTAS_ARCHIVOS_RE = /^\/api\/v1\/(?:documentos|importaciones\/estudiantes\/(?:vista-previa|confirmar))\/?(?:\?|$)/i;

// Conserva el campo `type` que espera ErroresHttp para responder 413/400 sin exponer detalles internos.
class ErrorCuerpo extends Error {
  constructor(readonly type: 'entity.too.large' | 'entity.parse.failed') {
    super(type);
  }
}

type SolicitudJson = IncomingMessage & { body?: unknown };

// Lector JSON propio sin depender de paquetes transitivos (body-parser/express) al usar bodyParser: false.
function lectorJson(req: SolicitudJson, res: ServerResponse, next: (err?: unknown) => void) {
  const metodo = req.method ?? '';
  if (metodo !== 'POST' && metodo !== 'PUT' && metodo !== 'PATCH') return next();
  const contentType = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) return next();

  const limite = RUTAS_ARCHIVOS_RE.test(req.url ?? '') ? LIMITE_JSON_ARCHIVOS : LIMITE_JSON_ESTANDAR;
  let total = 0;
  let finalizado = false;
  const trozos: Buffer[] = [];

  const limpiar = () => {
    trozos.length = 0;
    req.removeListener('data', alRecibir);
    req.removeListener('error', alFallar);
    req.removeListener('end', alTerminar);
    req.removeListener('close', alCerrar);
  };
  // Garantiza que next() se invoque una sola vez y libera referencias de memoria inmediatamente.
  const terminar = (err?: unknown) => {
    if (finalizado) return;
    finalizado = true;
    limpiar();
    next(err);
  };
  // Corta sin drenar indefinidamente: detiene lectura, envía Connection: close y hace FIN limpio
  // tras entregar la respuesta 413 (evita ECONNRESET en Windows/Node 24 antes de leer el cuerpo JSON).
  const rechazarExcesivo = () => {
    req.pause();
    if (!res.headersSent) res.setHeader('Connection', 'close');
    res.once('finish', () => {
      const socket = res.socket;
      if (!socket || socket.destroyed) return;
      socket.end();
      const timer = setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 2000);
      timer.unref();
    });
    terminar(new ErrorCuerpo('entity.too.large'));
  };

  const alRecibir = (chunk: Buffer) => {
    if (finalizado) return;
    total += chunk.length;
    if (total > limite) {
      rechazarExcesivo();
      return;
    }
    trozos.push(chunk);
  };
  const alFallar = () => terminar(new ErrorCuerpo('entity.parse.failed'));
  const alCerrar = () => {
    if (finalizado) return;
    finalizado = true;
    limpiar();
  };
  const alTerminar = () => {
    if (finalizado) return;
    if (total === 0) {
      req.body = {};
      return terminar();
    }
    try {
      const cuerpo = Buffer.concat(trozos, total).toString('utf8');
      req.body = JSON.parse(cuerpo) as unknown;
      terminar();
    } catch {
      terminar(new ErrorCuerpo('entity.parse.failed'));
    }
  };

  // Corte temprano por cabecera para evitar reservar memoria ante cuerpos evidentemente excesivos.
  const contentLength = req.headers['content-length'];
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > limite) {
    return rechazarExcesivo();
  }

  req.on('data', alRecibir);
  req.on('error', alFallar);
  req.on('end', alTerminar);
  req.once('close', alCerrar);
}

export async function iniciar(port: number) {
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false, bodyParser: false });
  app.setGlobalPrefix('api/v1');
  app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // El lector de voz aplica su propio límite. No entregar el cuerpo a los lectores JSON/form.
    if (esPostVoz(req) && req.headers['content-type'] !== 'audio/pcm') delete req.headers['content-type'];
    next();
  });
  app.use(lectorJson);
  app.enableShutdownHooks();
  const host = process.env.HOST ?? '127.0.0.1';
  await app.listen(port, host);
  return app;
}

if (require.main === module) {
  iniciar(Number(process.env.PORT ?? 3000))
    .then(async app => console.log('Ohana v1.0.0 · ' + await app.getUrl() + '/api/v1/openapi.json'))
    .catch(() => {
      console.error('No se pudo iniciar Ohana. Revisa OHANA_JWT_SECRET, DATABASE_URL, PORT y el catálogo local.');
      process.exitCode = 1;
    });
}
