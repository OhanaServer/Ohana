import {
  BadRequestException, CanActivate, createParamDecorator,
  ExecutionContext, Injectable, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { IncomingMessage } from 'node:http';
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
