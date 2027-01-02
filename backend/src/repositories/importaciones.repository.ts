import { DatabaseError, type PoolClient } from 'pg';
import { ErrorDominio } from '../entities/errores';
import type { ImportacionesRepository, LoteImportacion } from '../ports/output';
import { normalizarTextoComparacion } from '../services/importacion-texto';

export class PgImportaciones implements ImportacionesRepository {
  constructor(private readonly sql: PoolClient) {}

  async cursosPorNombre(): Promise<Map<string, string | null>> {
    const { rows } = await this.sql.query<{ id: string; name: string }>(
      'SELECT id, name FROM courses WHERE app_is_member()',
    );
    const mapa = new Map<string, string | null>();
    for (const row of rows) {
      const clave = normalizarTextoComparacion(row.name);
      // Si dos cursos distintos colisionan al normalizar (p. ej. "Ingreso v1" vs "Ingreso V1"), marcar como ambiguo (null).
      if (mapa.has(clave) && mapa.get(clave) !== row.id) {
        mapa.set(clave, null);
      } else {
        mapa.set(clave, row.id);
      }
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
    if (ids.length === 0) return new Set();
    // Una sola llamada SECURITY DEFINER devuelve únicamente los UUID válidos de esta institución.
    const { rows } = await this.sql.query<{ id: string }>(
      'SELECT app_valid_family_ids($1::uuid[]) AS id',
      [ids],
    );
    return new Set(rows.map(r => r.id));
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
    try {
      await this.sql.query(
        `INSERT INTO imported_students_map (external_key, student_id, import_id)
         VALUES ($1, $2, $3)`,
        [datos.claveExterna, estudiante.id, datos.importId],
      );
    } catch (error) {
      // Dos confirmaciones concurrentes con distinta Idempotency-Key y la misma claveExterna
      // colisionan en UNIQUE (institution_id, external_key); devolvemos 409 en vez de 500.
      if (error instanceof DatabaseError && error.code === '23505') {
        throw new ErrorDominio('conflicto');
      }
      throw error;
    }
    return estudiante.id;
  }
}
