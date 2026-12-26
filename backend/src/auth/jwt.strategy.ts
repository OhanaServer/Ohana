import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { roles, type ContextoAutenticado } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import type { Tokens } from '../ports/output';

const emisor = 'ohana-api';
const audiencia = 'ohana-api-v1';
const duracion = 8 * 60 * 60;
const firma = { issuer: emisor, audience: audiencia };
const verificado = z.object({
  header: z.strictObject({ alg: z.literal('HS256'), typ: z.literal('JWT') }),
  payload: z.strictObject({
    iss: z.literal(emisor), aud: z.literal(audiencia), jti: z.uuidv4(),
    iat: z.int().positive(), exp: z.int().positive(), sub: z.uuid(),
    userId: z.uuid(), institutionId: z.uuid(), role: z.enum(roles),
  }),
});

export function configurarJwt() {
  const clave = z.base64().safeParse(process.env.OHANA_JWT_SECRET);
  if (!clave.success || Buffer.from(clave.data, 'base64').length < 32) {
    throw new Error('Configura OHANA_JWT_SECRET con al menos 32 bytes aleatorios en Base64');
  }
  return { secret: Buffer.from(clave.data, 'base64') };
}

@Injectable()
export class JwtStrategy implements Tokens {
  constructor(private readonly jwt: JwtService) {}

  async emitir({ userId, institutionId, role }: ContextoAutenticado) {
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + duracion;
    const token = await this.jwt.signAsync({ userId, institutionId, role, iat, exp },
      { ...firma, algorithm: 'HS256', subject: userId, jwtid: randomUUID() });
    return { token, vence: new Date(exp * 1000) };
  }

  async verificar(token: string): Promise<ContextoAutenticado> {
    try {
      const datos = await this.jwt.verifyAsync<object>(token, { ...firma, algorithms: ['HS256'], complete: true });
      const { userId, institutionId, role, sub, iat, exp } = verificado.parse(datos).payload;
      const ahora = Math.floor(Date.now() / 1000);
      if (sub === userId && iat <= ahora && exp > ahora && exp - iat <= duracion) {
        return Object.freeze({ userId, institutionId, role });
      }
    } catch {
      // Los fallos de verificación y de esquema comparten la misma respuesta pública.
    }
    throw new ErrorDominio('sesion');
  }
}
