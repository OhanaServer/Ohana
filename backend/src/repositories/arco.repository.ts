import type { PoolClient } from 'pg';
import type { ArcoRepository, ResultadoEliminacionArco } from '../ports/output';

// Ejecuta supresión ARCO estrictamente acotada al estudiante fijado en app.arco_student_id
// dentro de la transacción ya validada con bloqueo FOR UPDATE sobre el perfil del titular.
export class PgArco implements ArcoRepository {
  constructor(private readonly sql: PoolClient) {}

  async suprimirPerfil(perfilId: string): Promise<ResultadoEliminacionArco> {
    await this.sql.query("SELECT set_config('app.arco_student_id', $1, true)", [perfilId]);
    try {
      const diac = await this.sql.query('DELETE FROM diac_validaciones WHERE nino_id=$1', [perfilId]);
      const expedientes = await this.sql.query('DELETE FROM clinical_records WHERE student_id=$1', [perfilId]);
      const pautas = await this.sql.query('DELETE FROM classroom_guidelines WHERE student_id=$1', [perfilId]);
      const observaciones = await this.sql.query('DELETE FROM observaciones_aula WHERE nino_id=$1', [perfilId]);
      const episodios = await this.sql.query('DELETE FROM registros_crisis_abc WHERE perfil_id=$1', [perfilId]);
      const docs = await this.sql.query<{ object_key: string }>(
        'DELETE FROM private_documents WHERE student_id=$1 RETURNING object_key',
        [perfilId],
      );
      const importaciones = await this.sql.query('DELETE FROM imported_students_map WHERE student_id=$1', [perfilId]);
      const consentimientos = await this.sql.query('DELETE FROM consentimientos_lopdp WHERE perfil_id=$1', [perfilId]);
      const perfiles = await this.sql.query('DELETE FROM students WHERE id=$1', [perfilId]);
      return {
        objectKeys: docs.rows.map(r => r.object_key),
        eliminados: {
          diacValidaciones: diac.rowCount ?? 0,
          expedientesClinicos: expedientes.rowCount ?? 0,
          pautasAula: pautas.rowCount ?? 0,
          observacionesAula: observaciones.rowCount ?? 0,
          episodiosAbc: episodios.rowCount ?? 0,
          documentos: docs.rowCount ?? 0,
          importacionesMapa: importaciones.rowCount ?? 0,
          consentimientos: consentimientos.rowCount ?? 0,
          perfiles: perfiles.rowCount ?? 0,
        },
      };
    } finally {
      await this.sql.query("SELECT set_config('app.arco_student_id', '', true)");
    }
  }

  async encolarLimpiezaMinio(objectKey: string): Promise<void> {
    await this.sql.query(
      `INSERT INTO arco_pending_cleanups (object_key)
       SELECT $1
       WHERE NOT EXISTS (
         SELECT 1 FROM arco_pending_cleanups WHERE object_key = $1
       )`,
      [objectKey],
    );
  }
}
