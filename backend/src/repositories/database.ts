import { Inject, Injectable, OnModuleDestroy, Scope, UnauthorizedException } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { Pool, type PoolClient } from 'pg';
import { z } from 'zod';
import type { Adulto, ContextoAutenticado } from '../entities/domain';
import { VIDEOS, type AlmacenamientoVideoPort, type Repositorios, type Transacciones } from '../ports/output';
import { PgPerfiles } from './perfiles.repository';
import { PgCrisis } from './crisis.repository';
import { PgDirectorio } from './directorio.repository';
import { PgDocumentos } from './documentos.repository';
import { PgImportaciones } from './importaciones.repository';
import { PgArco } from './arco.repository';

export function conexion(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('Configura DATABASE_URL');
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  pool.on('error', () => console.error('Conexión inactiva de PostgreSQL interrumpida.'));
  return pool;
}

export type ActorInstitucional = Adulto;

export interface Contexto {
  institucion: string;
  actor?: ActorInstitucional;
  huella?: string;
  correo?: string;
}

// Conexión y contexto duran exactamente una transacción, también ante errores.
export async function conContexto<T>(pool: Pool, contexto: Contexto, fn: (c: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  let descartar = false;
  try {
    await client.query('BEGIN');
    const { institucion, actor, huella, correo } = contexto;
    const control = await client.query<{ seguro: boolean }>(
      `SELECT NOT (rolsuper OR rolbypassrls OR pg_has_role(current_user, t.relowner, 'MEMBER')) AS seguro,
              set_config('app.current_institution_id', $1, true),
              set_config('app.current_user_id', $2, true),
              set_config('app.current_role', $3, true),
              set_config('app.session_hash', $4, true),
              set_config('app.login_email', $5, true),
              set_config('app.lookup_user_id', '', true),
              set_config('app.arco_student_id', '', true)
       FROM pg_roles r, pg_class t WHERE r.rolname=current_user AND t.oid='users'::regclass`,
      [institucion, actor?.id ?? '', actor?.rol ?? '', huella ?? '', correo ?? ''],
    );
    if (!control.rows[0]?.seguro) throw new Error('Se requiere un rol de aplicación sin privilegios de propietario ni BYPASSRLS');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { descartar = true; }
    throw error;
  } finally {
    client.release(descartar);
  }
}

@Injectable()
export class Database implements OnModuleDestroy {
  readonly pool = conexion();
  // La API v1 se publica por institución. Ningún campo HTTP decide la institución.
  readonly institucion = z.uuid().parse(process.env.OHANA_INSTITUTION_ID ?? '00000000-0000-4000-8000-000000000001');

  onModuleDestroy() { return this.pool.end(); }
}

@Injectable({ scope: Scope.REQUEST })
export class PgTransacciones implements Transacciones {
  constructor(
    private readonly db: Database,
    @Inject(REQUEST) private readonly request: { auth?: ContextoAutenticado },
    @Inject(VIDEOS) private readonly videos: AlmacenamientoVideoPort,
  ) {}

  ejecutar<T>(operacion: (repos: Repositorios) => Promise<T>) {
    const auth = this.request.auth;
    if (!auth || auth.institutionId !== this.db.institucion) throw new UnauthorizedException();
    const actor = { id: auth.userId, rol: auth.role };
    return conContexto(this.db.pool, { institucion: this.db.institucion, actor }, client =>
      operacion({
        perfiles: new PgPerfiles(client),
        crisis: new PgCrisis(client, this.videos),
        directorio: new PgDirectorio(client),
        documentos: new PgDocumentos(client),
        importaciones: new PgImportaciones(client),
        arco: new PgArco(client),
      }));
  }
}
