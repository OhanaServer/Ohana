import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { roles, type Adulto, type Cuenta, type Rol } from '../entities/domain';
import type { IdentidadRepository } from '../ports/output';
import { conContexto, Database } from './database';

@Injectable()
export class PgIdentidad implements IdentidadRepository {
  constructor(private readonly db: Database) {}

  private ejecutar<T>(fn: (client: PoolClient) => Promise<T>, datos: { huella?: string; correo?: string }) {
    return conContexto(this.db.pool, { institucion: this.db.institucion, ...datos }, fn);
  }

  registrar(correo: string, clave: string, rol: Rol) {
    return this.ejecutar(async sql => (await sql.query<Adulto>(
      `INSERT INTO users (correo,clave,role) VALUES ($1,$2,$3)
       ON CONFLICT (institution_id,correo) DO NOTHING RETURNING id,role AS rol`, [correo, clave, rol],
    )).rows[0], { correo });
  }

  buscar(correo: string) {
    return this.ejecutar(async sql => (await sql.query<Cuenta>(
      'SELECT id,role AS rol,clave FROM users WHERE correo=$1 AND role=ANY($2::text[])', [correo, roles],
    )).rows[0], { correo });
  }

  iniciar(id: string, huella: string, vence: Date) {
    return this.ejecutar(async sql => {
      await sql.query('DELETE FROM sesiones WHERE vence <= now()');
      await sql.query('INSERT INTO sesiones (usuario_id,huella,vence) VALUES ($1,$2,$3)', [id, huella, vence]);
    }, { huella });
  }

  autenticar(huella: string) {
    return this.ejecutar(async sql => (await sql.query<Adulto>(
      `SELECT u.id,u.role AS rol FROM users u JOIN sesiones s
         ON u.id=s.usuario_id AND u.institution_id=s.institution_id
       WHERE s.huella=$1 AND s.vence > now() AND u.role=ANY($2::text[])`, [huella, roles],
    )).rows[0], { huella });
  }

  cerrar(huella: string) {
    return this.ejecutar(async sql => {
      await sql.query('DELETE FROM sesiones WHERE huella=$1', [huella]);
    }, { huella });
  }
}
