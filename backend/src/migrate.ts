import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { conexion } from './repositories/database';

export async function migrar() {
  const pool = conexion();
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(43527002)');
      await client.query('CREATE TABLE IF NOT EXISTS migraciones (archivo text PRIMARY KEY)');
      for (const archivo of ['001_core.sql']) {
        const aplicada = await client.query('SELECT 1 FROM migraciones WHERE archivo=$1', [archivo]);
        if (aplicada.rowCount) continue;
        const sql = await readFile(join(__dirname, '../../migrations', archivo), 'utf8');
        await client.query(sql);
        await client.query('INSERT INTO migraciones VALUES ($1)', [archivo]);
      }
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
  migrar().catch(() => {
    console.error('No se pudo migrar. Revisa DATABASE_URL, conectividad y permisos DDL.');
    process.exitCode = 1;
  });
}
