import { Inject, Injectable } from '@nestjs/common';
import { ErrorDominio } from '../entities/errores';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { rolesInstitucionales, rolesV1, type Alta, type Credenciales, type Rol } from '../entities/domain';
import { IDENTIDAD, TOKENS, type IdentidadRepository, type Tokens } from '../ports/output';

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
  constructor(
    @Inject(IDENTIDAD) private readonly repo: IdentidadRepository,
    @Inject(TOKENS) private readonly tokens: Tokens,
  ) {}

  async registrar({ correo, clave, rol }: Alta) {
    const sal = randomBytes(16).toString('hex');
    const hash = (await derivar(clave, sal)).toString('hex');
    const adulto = await this.repo.registrar(correo, `${sal}:${hash}`, rol);
    if (!adulto) throw new ErrorDominio('conflicto');
    return adulto;
  }

  async iniciar({ correo, clave }: Credenciales, canal: 'v1' | 'institucional' = 'v1') {
    const cuenta = await this.repo.buscar(correo);
    const [sal, hash] = cuenta?.clave.split(':') ?? [];
    const prueba = await derivar(clave, sal ?? randomBytes(16).toString('hex'));
    const disponibles: readonly Rol[] = canal === 'v1' ? rolesV1 : rolesInstitucionales;
    if (!cuenta || !hash || !timingSafeEqual(prueba, Buffer.from(hash, 'hex')) || !disponibles.includes(cuenta.rol)) {
      throw new ErrorDominio('sesion');
    }
    const { token, vence } = await this.tokens.emitir({
      userId: cuenta.id, role: cuenta.rol, institutionId: this.repo.institucion,
    });
    await this.repo.iniciar(cuenta.id, huella(token), vence);
    return { id: cuenta.id, rol: cuenta.rol, token, vence };
  }

  async autenticar(token: string) {
    const sesion = await this.tokens.verificar(token);
    if (sesion.institutionId !== this.repo.institucion) throw new ErrorDominio('sesion');
    const adulto = await this.repo.autenticar(huella(token));
    if (!adulto || adulto.id !== sesion.userId || adulto.rol !== sesion.role) throw new ErrorDominio('sesion');
    return sesion;
  }

  cerrar(token: string) { return this.repo.cerrar(huella(token)); }
}
