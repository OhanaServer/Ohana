import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';
import type { Repositorios, Transacciones } from '../ports/output';
import { PgPerfiles } from './perfiles.repository';
import { PgCrisis } from './crisis.repository';

export function conexion() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Configura DATABASE_URL');
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  pool.on('error', () => console.error('Conexión inactiva de PostgreSQL interrumpida.'));
  return pool;
}

@Injectable()
export class Database implements Transacciones, OnModuleDestroy {
  readonly pool = conexion();

  async ejecutar<T>(operacion: (repos: Repositorios) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let descartar = false;
    try {
      await client.query('BEGIN');
      const resultado = await operacion({ perfiles: new PgPerfiles(client), crisis: new PgCrisis(client) });
      await client.query('COMMIT');
      return resultado;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        descartar = true;
      }
      throw error;
    } finally {
      client.release(descartar);
    }
  }

  onModuleDestroy() { return this.pool.end(); }
}
