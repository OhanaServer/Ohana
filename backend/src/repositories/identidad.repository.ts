import { Injectable } from '@nestjs/common';
import type { Adulto, Cuenta, Rol } from '../entities/domain';
import type { IdentidadRepository } from '../ports/output';
import { Database } from './database';

@Injectable()
export class PgIdentidad implements IdentidadRepository {
  constructor(private readonly db: Database) {}

  async registrar(correo: string, clave: string, rol: Rol) {
    return (await this.db.pool.query<Adulto>(
      'INSERT INTO usuarios (correo,clave,rol) VALUES ($1,$2,$3) ON CONFLICT (correo) DO NOTHING RETURNING id,rol',
      [correo, clave, rol],
    )).rows[0];
  }

  async buscar(correo: string) {
    return (await this.db.pool.query<Cuenta>(
      'SELECT id,rol,clave FROM usuarios WHERE correo=$1', [correo],
    )).rows[0];
  }

  async iniciar(id: string, huella: string, vence: Date) {
    await this.db.pool.query('DELETE FROM sesiones WHERE vence <= now()');
    await this.db.pool.query('INSERT INTO sesiones (usuario_id,huella,vence) VALUES ($1,$2,$3)', [id, huella, vence]);
  }

  async autenticar(huella: string) {
    return (await this.db.pool.query<Adulto>(
      `SELECT u.id,u.rol FROM usuarios u JOIN sesiones s ON u.id=s.usuario_id
       WHERE s.huella=$1 AND s.vence > now()`, [huella],
    )).rows[0];
  }

  async cerrar(huella: string) {
    await this.db.pool.query('DELETE FROM sesiones WHERE huella=$1', [huella]);
  }
}
