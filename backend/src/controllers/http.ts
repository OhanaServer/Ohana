import {
  ArgumentsHost, BadRequestException, CanActivate, Catch, createParamDecorator,
  ExceptionFilter, ExecutionContext, HttpException, Injectable, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ZodType } from 'zod';
import type { Adulto } from '../entities/domain';
import { IdentidadService } from '../services/identidad.service';

export const Publico = () => SetMetadata('publico', true);
type Solicitud = IncomingMessage & { adulto: Adulto; token: string };
export const Sesion = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<Solicitud>();
  return req.adulto;
});

@Injectable()
export class SesionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly identidad: IdentidadService) {}

  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.get<boolean>('publico', ctx.getHandler())) return true;
    const req = ctx.switchToHttp().getRequest<Solicitud>();
    const token = /^Bearer ([\w-]{43})$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();
    req.adulto = await this.identidad.autenticar(token);
    req.token = token;
    return true;
  }
}

export function validar<T>(schema: ZodType<T>, valor: unknown): T {
  const parsed = schema.safeParse(valor);
  if (!parsed.success) throw new BadRequestException();
  return parsed.data;
}

const errores: Record<number, [string, string]> = {
  400: ['ENTRADA_INVALIDA', 'Revisa los datos enviados.'],
  401: ['NO_AUTENTICADO', 'Inicia sesión para continuar.'],
  403: ['ACCESO_DENEGADO', 'No tienes permiso para esta operación.'],
  404: ['NO_ENCONTRADO', 'Recurso no disponible.'],
  409: ['CONFLICTO', 'La solicitud entra en conflicto con el estado actual.'],
  413: ['CUERPO_EXCESIVO', 'La solicitud supera el tamaño permitido.'],
  416: ['RANGO_INVALIDO', 'Intervalo no disponible.'],
  500: ['ERROR_INTERNO', 'No se pudo completar la solicitud.'],
};

@Catch()
export class ErroresHttp implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<ServerResponse>();
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const [code, message] = errores[status] ?? errores[500]!;
    const traceId = randomUUID();
    if (status >= 500) console.error({ code, traceId });
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ code, message, traceId }));
  }
}
