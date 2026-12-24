import { ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Login, Registro } from '../dtos/requests';
import { IDENTIDAD, type IdentidadRepository } from '../ports/output';

function derivar(clave: string, sal: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(clave, sal, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

function huella(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class IdentidadService {
  constructor(@Inject(IDENTIDAD) private readonly repo: IdentidadRepository) {}

  async registrar({ correo, clave, rol }: Registro) {
    const sal = randomBytes(16).toString('hex');
    const hash = (await derivar(clave, sal)).toString('hex');
    const adulto = await this.repo.registrar(correo, `${sal}:${hash}`, rol);
    if (!adulto) throw new ConflictException();
    return adulto;
  }

  async iniciar({ correo, clave }: Login) {
    const cuenta = await this.repo.buscar(correo);
    const [sal, hash] = cuenta?.clave.split(':') ?? [];
    const prueba = await derivar(clave, sal ?? randomBytes(16).toString('hex'));
    if (!cuenta || !hash || !timingSafeEqual(prueba, Buffer.from(hash, 'hex'))) {
      throw new UnauthorizedException();
    }
    const token = randomBytes(32).toString('base64url');
    const vence = new Date(Date.now() + 8 * 3600_000);
    await this.repo.iniciar(cuenta.id, huella(token), vence);
    return { id: cuenta.id, rol: cuenta.rol, token, vence };
  }

  async autenticar(token: string) {
    const adulto = await this.repo.autenticar(huella(token));
    if (!adulto) throw new UnauthorizedException();
    return adulto;
  }

  cerrar(token: string) { return this.repo.cerrar(huella(token)); }
}
