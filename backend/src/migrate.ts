import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import { conexion } from './repositories/database';

const archivos = ['001_core.sql', '002_institutions.sql', '003_rls.sql'];

async function otorgarAcceso(client: PoolClient, rol: string) {
  const { rows } = await client.query<{ esquema: string; nombre: string }>(
    `SELECT quote_ident(current_schema()) AS esquema, quote_ident(rolname) AS nombre
     FROM pg_roles WHERE rolname=$1 AND NOT rolsuper AND NOT rolbypassrls AND rolname <> current_user`, [rol],
  );
  const app = rows[0];
  if (!app) throw new Error('Configura un rol de aplicación separado y sin BYPASSRLS');
  await client.query(`
    GRANT USAGE ON SCHEMA ${app.esquema} TO ${app.nombre};
    GRANT SELECT ON institutions, courses, teacher_assignments TO ${app.nombre};
    GRANT SELECT, INSERT ON users, consentimientos_lopdp TO ${app.nombre};
    GRANT SELECT, INSERT, DELETE ON sesiones TO ${app.nombre};
    GRANT SELECT, INSERT, UPDATE (alias, edad) ON students TO ${app.nombre};
    GRANT SELECT, INSERT, UPDATE (efectividad, valorada_en) ON registros_crisis_abc TO ${app.nombre};
    GRANT SELECT, INSERT, UPDATE, DELETE ON clinical_records, classroom_guidelines TO ${app.nombre};
  `);
}

export async function migrar(url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
  rol = process.env.OHANA_APP_ROLE) {
  const pool = conexion(url);
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(43527002)');
      await client.query('CREATE TABLE IF NOT EXISTS migraciones (archivo text PRIMARY KEY)');
      for (const archivo of archivos) {
        const aplicada = await client.query('SELECT 1 FROM migraciones WHERE archivo=$1', [archivo]);
        if (aplicada.rowCount) continue;
        const sql = await readFile(join(__dirname, '../../migrations', archivo), 'utf8');
        await client.query(sql);
        await client.query('INSERT INTO migraciones VALUES ($1)', [archivo]);
      }
      if (rol) await otorgarAcceso(client, rol);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  migrar().then(() => console.log('Migraciones verificadas', archivos.join(', '))).catch(() => {
    console.error('No se pudo migrar. Revisa MIGRATION_DATABASE_URL, OHANA_APP_ROLE y permisos DDL.');
    process.exitCode = 1;
  });
}
