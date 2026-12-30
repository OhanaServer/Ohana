import type { PoolClient } from 'pg';
import type { ImportacionesRepository, LoteImportacion } from '../ports/output';
import { normalizarTextoComparacion } from '../services/importacion-parser';

export class PgImportaciones implements ImportacionesRepository {
  constructor(private readonly sql: PoolClient) {}

  async cursosPorNombre(): Promise<Map<string, string>> {
    const { rows } = await this.sql.query<{ id: string; name: string }>(
      'SELECT id, name FROM courses WHERE app_is_member()',
    );
    const mapa = new Map<string, string>();
    for (const row of rows) {
      mapa.set(normalizarTextoComparacion(row.name), row.id);
    }
    return mapa;
  }

  async clavesExistentes(claves: string[]): Promise<Set<string>> {
    if (claves.length === 0) return new Set();
    const { rows } = await this.sql.query<{ external_key: string }>(
      'SELECT external_key FROM imported_students_map WHERE external_key = ANY($1::text[])',
      [claves],
    );
    return new Set(rows.map(r => r.external_key));
  }

  async familiasExistentes(ids: string[]): Promise<Set<string>> {
    const encontradas = new Set<string>();
    for (const id of ids) {
      // Consultar solo el UUID solicitado respetando user_read sin exponer correos ni hashes.
      await this.sql.query("SELECT set_config('app.lookup_user_id', $1, true)", [id]);
      const { rows } = await this.sql.query<{ id: string }>(
        "SELECT id FROM users WHERE id=$1 AND role IN ('FAMILIA', 'REPRESENTANTE')",
        [id],
      );
      if (rows[0]) encontradas.add(rows[0].id);
    }
    await this.sql.query("SELECT set_config('app.lookup_user_id', '', true)");
    return encontradas;
  }

  async buscarLote(idempotencyKey: string): Promise<LoteImportacion | undefined> {
    return (await this.sql.query<LoteImportacion>(
      `SELECT id, content_sha256 AS "contentSha256", accepted_count AS "acceptedCount"
       FROM student_imports WHERE idempotency_key=$1`,
      [idempotencyKey],
    )).rows[0];
  }

  async crearLote(
    idempotencyKey: string,
    contentSha256: string,
    createdBy: string,
    acceptedCount: number,
  ): Promise<LoteImportacion | undefined> {
    return (await this.sql.query<LoteImportacion>(
      `INSERT INTO student_imports (idempotency_key, content_sha256, created_by, accepted_count)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (institution_id, idempotency_key) DO NOTHING
       RETURNING id, content_sha256 AS "contentSha256", accepted_count AS "acceptedCount"`,
      [idempotencyKey, contentSha256, createdBy, acceptedCount],
    )).rows[0];
  }

  async insertarEstudianteImportado(datos: {
    importId: string;
    claveExterna: string;
    alias: string;
    edad: number;
    courseId: string;
    familiaId: string | null;
  }): Promise<string> {
    const estudiante = (await this.sql.query<{ id: string }>(
      `INSERT INTO students (familia_id, course_id, alias, edad)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [datos.familiaId, datos.courseId, datos.alias, datos.edad],
    )).rows[0]!;
    await this.sql.query(
      `INSERT INTO imported_students_map (external_key, student_id, import_id)
       VALUES ($1, $2, $3)`,
      [datos.claveExterna, estudiante.id, datos.importId],
    );
    return estudiante.id;
  }
}
