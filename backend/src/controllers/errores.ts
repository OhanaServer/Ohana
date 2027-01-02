import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Inject } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DatabaseError } from 'pg';
import type { AccionAuditoria, ContextoAutenticado } from '../entities/domain';
import { ErrorDominio, type Motivo } from '../entities/errores';
import { AUDITORIA, type AuditoriaPort } from '../ports/output';
import { proveedorIA } from '../repositories/gemini-api.adapter';
import { esPostVoz } from './http';

// Lista cerrada compartida con OpenAPI. Nunca interpolar mensajes de excepciones.
export const errores = {
  400: ['ENTRADA_INVALIDA', 'Revisa los datos enviados.'],
  401: ['NO_AUTENTICADO', 'Inicia sesión para continuar.'],
  403: ['ACCESO_DENEGADO', 'No tienes permiso para esta operación.'],
  404: ['NO_ENCONTRADO', 'Recurso no disponible.'],
  409: ['CONFLICTO', 'La solicitud entra en conflicto con el estado actual.'],
  413: ['CUERPO_EXCESIVO', 'La solicitud supera el tamaño permitido.'],
  416: ['RANGO_INVALIDO', 'Intervalo no disponible.'],
  422: ['CONTEXTO_NO_APTO', 'El contexto no permite preparar un borrador.'],
  500: ['ERROR_INTERNO', 'No se pudo completar la solicitud.'],
  502: ['BORRADOR_RECHAZADO', 'El borrador no superó la revisión automática.'],
  503: ['ANALISIS_NO_DISPONIBLE', 'El análisis no está disponible. Puedes consultar el reporte básico.'],
} as const;
export type EstadoError = keyof typeof errores;

const estados: Record<Motivo, EstadoError> = {
  datos: 400, sesion: 401, permiso: 403, ausente: 404, conflicto: 409,
  riesgo: 422, salida: 502, indisponible: 503, exceso: 413,
};

function estado(error: unknown): EstadoError {
  if (error instanceof ErrorDominio) return estados[error.motivo];
  if (error instanceof HttpException) {
    const status = error.getStatus();
    if (Object.hasOwn(errores, status)) return status as EstadoError;
  }
  // Express puede fallar al leer el cuerpo antes de ejecutar un controlador.
  if (error instanceof Error && 'type' in error) {
    if (error.type === 'entity.too.large') return 413;
    if (error.type === 'entity.parse.failed') return 400;
  }
  return 500;
}

// No copiar name, code ni otros campos de la excepción. Pueden contener datos de la solicitud.
function tipoInterno(error: unknown) {
  if (error instanceof DatabaseError) return 'DatabaseError';
  if (error instanceof HttpException) return 'HttpException';
  if (error instanceof TypeError) return 'TypeError';
  if (error instanceof RangeError) return 'RangeError';
  return error instanceof Error ? 'Error' : 'Unknown';
}

function accionDeUrl(method: string | undefined, url: string | undefined): AccionAuditoria {
  const ruta = (url ?? '').split('?')[0] ?? '';
  if (/^\/api\/v1\/ninos\/[^/]+\/historial\/?$/i.test(ruta)) return 'ACCESO_HISTORIAL';
  if (/^\/api\/v1\/ninos\/[^/]+\/supresion-arco\/?$/i.test(ruta)) return 'SUPRESION_ARCO';
  if (/^\/api\/v1\/ninos\/[^/]+\/consentimiento-analisis/i.test(ruta)) return 'DECISION_ANALISIS';
  if (/^\/api\/v1\/ninos\/[^/]+\/analisis\/?$/i.test(ruta)) return 'ACCESO_ANALISIS';
  if (/^\/api\/v1\/ninos\/[^/]+\/diac/i.test(ruta)) return 'ACCESO_DIAC';
  if (/^\/api\/v1\/documentos(?:\/|$)/i.test(ruta)) return 'ACCESO_DOCUMENTOS';
  if (method === 'POST' && /^\/api\/v1\/consentimientos\/?$/i.test(ruta)) return 'DECISION_CONSENTIMIENTO';
  if (/^\/api\/v1\/ninos\/[^/]+\/?$/i.test(ruta)) return 'ACCESO_PERFIL';
  return 'ACCESO_HTTP';
}

@Catch()
export class ErroresHttp implements ExceptionFilter {
  private readonly eventoAnalisis = proveedorIA() === 'gemini' ? 'ANALISIS_EXTERNO_IA' : 'ANALISIS_LOCAL';

  constructor(@Inject(AUDITORIA) private readonly auditoria: AuditoriaPort) {}

  async catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<ServerResponse>();
    const status = estado(error);
    const [code, message] = errores[status];
    const req = host.switchToHttp().getRequest<IncomingMessage & { auth?: ContextoAutenticado }>();
    // También cubre el rechazo del guard y los errores del lector JSON previo al controlador.
    if (req.method === 'POST' && /^\/api\/v1\/ninos\/[^/?]+\/analisis\/?(?:\?|$)/i.test(req.url ?? '')) {
      console.info({ evento: this.eventoAnalisis, resultado: code });
    }
    if (req.method === 'POST' && /^\/api\/v1\/ninos\/[^/?]+\/diac\/?(?:\?|$)/i.test(req.url ?? '')) {
      console.info({ evento: 'DIAC', resultado: code });
    }
    const traceId = randomUUID();
    if (status === 401 || status === 403) {
      const actor = status === 403 && req.auth ? { id: req.auth.userId, rol: req.auth.role } : undefined;
      try {
        await this.auditoria.registrar({
          accion: accionDeUrl(req.method, req.url),
          resultado: status === 401 ? 'RECHAZADO_401' : 'RECHAZADO_403',
          referenciaAuditoria: traceId,
          actor,
        });
      } catch {
        // La auditoría no debe impedir la respuesta HTTP uniforme ni filtrar detalles internos.
      }
    }
    if (status === 500) console.error({ code, traceId, exceptionName: tipoInterno(error) });
    if (esPostVoz(req)) {
      // Connection: close hace que Node finalice el socket al enviar la respuesta.
      // Destruirlo en res.finish puede truncar el JSON con ECONNRESET en Windows.
      req.pause();
      if (!res.headersSent) res.setHeader('Connection', 'close');
      req.socket.once('finish', () => req.destroy());
    }
    if (res.headersSent) return res.end();
    res.statusCode = status;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ code, message, traceId }));
  }
}
