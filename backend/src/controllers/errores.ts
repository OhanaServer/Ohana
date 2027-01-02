import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Inject } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ErrorDominio, type Motivo } from '../entities/errores';
import { ES_ERROR_BD, MOTOR_ANALISIS, type MotorConfigurado } from '../ports/output';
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
  if (error instanceof HttpException) return 'HttpException';
  if (error instanceof TypeError) return 'TypeError';
  if (error instanceof RangeError) return 'RangeError';
  return error instanceof Error ? 'Error' : 'Unknown';
}

@Catch()
export class ErroresHttp implements ExceptionFilter {
  constructor(
    @Inject(MOTOR_ANALISIS) private readonly motor: MotorConfigurado,
    @Inject(ES_ERROR_BD) private readonly esErrorBD: (error: unknown) => boolean,
  ) {}

  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<ServerResponse>();
    const status = estado(error);
    const [code, message] = errores[status];
    const req = host.switchToHttp().getRequest<IncomingMessage>();
    // También cubre el rechazo del guard y los errores del lector JSON previo al controlador.
    if (req.method === 'POST' && /^\/api\/v1\/ninos\/[^/?]+\/analisis\/?(?:\?|$)/i.test(req.url ?? '')) {
      console.info({ evento: this.motor.finalidad, resultado: code });
    }
    if (req.method === 'POST' && /^\/api\/v1\/ninos\/[^/?]+\/diac\/?(?:\?|$)/i.test(req.url ?? '')) {
      console.info({ evento: 'DIAC', resultado: code });
    }
    const traceId = randomUUID();
    if (status === 500) console.error({ code, traceId, exceptionName: this.esErrorBD(error) ? 'DatabaseError' : tipoInterno(error) });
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
