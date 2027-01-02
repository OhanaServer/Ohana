import {
  BadRequestException, CanActivate, createParamDecorator,
  ExecutionContext, Injectable, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { IncomingMessage } from 'node:http';
import type { ZodType } from 'zod';
import type { Adulto, ContextoAutenticado } from '../entities/domain';
import { IdentidadService } from '../services/identidad.service';
import type { AuditoriaPort, EntradaAuditoria } from '../ports/output';

export const Publico = () => SetMetadata('publico', true);
export function esPostVoz(req: IncomingMessage) {
  return req.method === 'POST' && /^\/api\/v1\/ninos\/[^/?]+\/voz\/?(?:\?|$)/i.test(req.url ?? '');
}

type Solicitud = IncomingMessage & { auth: ContextoAutenticado; token: string };
export const Sesion = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<Solicitud>();
  return { id: req.auth.userId, rol: req.auth.role } satisfies Adulto;
});

@Injectable()
export class SesionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly identidad: IdentidadService) {}

  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.get<boolean>('publico', ctx.getHandler())) return true;
    const req = ctx.switchToHttp().getRequest<Solicitud>();
    const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token || token.length > 2048) throw new UnauthorizedException();
    req.auth = await this.identidad.autenticar(token);
    req.token = token;
    return true;
  }
}

export function validar<T>(schema: ZodType<T>, valor: unknown): T {
  const parsed = schema.safeParse(valor);
  if (!parsed.success) throw new BadRequestException();
  return parsed.data;
}

export async function registrarAuditoriaSeguro(
  auditoria: AuditoriaPort,
  entrada: EntradaAuditoria,
): Promise<string | undefined> {
  try {
    return await auditoria.registrar(entrada);
  } catch {
    console.warn({ evento: 'AUDITORIA_ERROR', accion: entrada.accion, resultado: entrada.resultado });
    return undefined;
  }
}
