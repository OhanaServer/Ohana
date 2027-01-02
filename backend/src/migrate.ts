import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import { conexion } from './repositories/database';

const migraciones = [
  { archivo: '001_core.sql', revision: 1 },
  { archivo: '002_institutions.sql', revision: 1 },
  { archivo: '003_rls.sql', revision: 3 },
  { archivo: '004_directorio.sql', revision: 1 },
  { archivo: '005_cierre.sql', revision: 1 },
  { archivo: '006_analisis_local.sql', revision: 1 },
  { archivo: '007_analisis_externo.sql', revision: 1 },
  { archivo: '008_aula_diac.sql', revision: 1 },
  { archivo: '009_documentos_privados.sql', revision: 4 },
  { archivo: '010_importaciones_escolares.sql', revision: 2 },
  { archivo: '011_documentos_historial.sql', revision: 1 },
  { archivo: '012_audit_logs_arco.sql', revision: 1 },
];

async function otorgarAcceso(client: PoolClient, rol: string) {
  const { rows } = await client.query<{ esquema: string; nombre: string }>(
    `SELECT quote_ident(current_schema()) AS esquema, quote_ident(rolname) AS nombre
     FROM pg_roles WHERE rolname=$1 AND NOT rolsuper AND NOT rolbypassrls
       AND NOT pg_has_role(rolname, current_user, 'MEMBER')`, [rol],
  );
  const app = rows[0];
  if (!app) throw new Error('Configura un rol de aplicación separado y sin BYPASSRLS');
  await client.query(`
    GRANT USAGE ON SCHEMA ${app.esquema} TO ${app.nombre};
    ALTER POLICY consent_tenant ON consentimientos_lopdp TO ${app.nombre};
    GRANT EXECUTE ON FUNCTION app_psychologist_consent(uuid, uuid, text) TO ${app.nombre};
    GRANT EXECUTE ON FUNCTION app_permiso_aula(uuid, boolean) TO ${app.nombre};
    GRANT EXECUTE ON FUNCTION app_valid_family_ids(uuid[]) TO ${app.nombre};
    GRANT EXECUTE ON FUNCTION app_titular_arco(uuid) TO ${app.nombre};
    GRANT SELECT ON institutions, courses, teacher_assignments, directory_teachers TO ${app.nombre};
    GRANT SELECT, INSERT ON users, audit_logs, student_imports TO ${app.nombre};
    GRANT SELECT, INSERT, DELETE ON consentimientos_lopdp, sesiones, private_documents, imported_students_map TO ${app.nombre};
    GRANT SELECT, INSERT, UPDATE (alias, edad), DELETE ON students TO ${app.nombre};
    GRANT SELECT, INSERT, UPDATE (efectividad, valorada_en, cerrado_en), DELETE ON registros_crisis_abc TO ${app.nombre};
    GRANT SELECT, INSERT, UPDATE, DELETE ON clinical_records, classroom_guidelines TO ${app.nombre};
    GRANT SELECT, INSERT (nino_id, texto), DELETE ON observaciones_aula TO ${app.nombre};
    GRANT SELECT, INSERT (nino_id, expediente_id, version, grado, objetivo, estrategia, evaluacion, apoyo), DELETE
      ON diac_validaciones TO ${app.nombre};
    GRANT SELECT, INSERT (institution_id), DELETE ON pending_document_uploads TO ${app.nombre};
    GRANT SELECT, INSERT (object_key) ON arco_pending_cleanups TO ${app.nombre};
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
      // Las bases que ya aplicaron OH-10 deben sustituir las políticas anteriores una sola vez.
      await client.query('ALTER TABLE migraciones ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1');
      for (const { archivo, revision } of migraciones) {
        const aplicada = await client.query('SELECT 1 FROM migraciones WHERE archivo=$1 AND revision >= $2',
          [archivo, revision]);
        if (aplicada.rowCount) continue;
        const sql = await readFile(join(__dirname, '../../migrations', archivo), 'utf8');
        await client.query(sql);
        await client.query(`INSERT INTO migraciones (archivo,revision) VALUES ($1,$2)
          ON CONFLICT (archivo) DO UPDATE SET revision=EXCLUDED.revision`, [archivo, revision]);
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
  migrar().then(() => console.log('Migraciones verificadas', migraciones.map(m => m.archivo).join(', '))).catch(() => {
    console.error('No se pudo migrar. Revisa MIGRATION_DATABASE_URL, OHANA_APP_ROLE y permisos DDL.');
    process.exitCode = 1;
  });
}
