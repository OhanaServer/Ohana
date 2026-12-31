import type { PoolClient } from 'pg';
import type { DocumentoAlmacenado, DocumentoPrivado, TipoDocumento } from '../entities/domain';
import type { DocumentosRepository } from '../ports/output';

const columnasPublicas = `id, student_id AS "studentId", content_type AS "contentType",
  size_bytes AS "sizeBytes", sha256, created_at AS "createdAt"`;

// Todas las consultas operan dentro de conContexto; FORCE RLS restringe lectura y registro a la institución actual.
export class PgDocumentos implements DocumentosRepository {
  constructor(private readonly sql: PoolClient) {}

  async estudianteVisible(id: string): Promise<boolean> {
    // Alineado con private_documents_insert (009): para PSICOLOGO no basta INTERVENCION; exige HISTORIAL
    // antes de escribir el objeto en MinIO, devolviendo 403 sin llamadas de almacenamiento.
    return (await this.sql.query(
      `SELECT 1 FROM students
       WHERE id=$1
         AND (app_role() <> 'PSICOLOGO' OR (familia_id IS NOT NULL AND app_psychologist_consent(id, familia_id, 'HISTORIAL')))`,
      [id],
    )).rowCount === 1;
  }

  async registrar(datos: {
    objectKey: string;
    studentId: string | null;
    contentType: TipoDocumento;
    sizeBytes: number;
    sha256: string;
    uploadedBy: string;
  }): Promise<DocumentoPrivado> {
    return (await this.sql.query<DocumentoPrivado>(
      `INSERT INTO private_documents (student_id, object_key, content_type, size_bytes, sha256, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${columnasPublicas}`,
      [datos.studentId, datos.objectKey, datos.contentType, datos.sizeBytes, datos.sha256, datos.uploadedBy],
    )).rows[0]!;
  }

  async listar(studentId?: string): Promise<DocumentoPrivado[]> {
    return (await this.sql.query<DocumentoPrivado>(
      `SELECT ${columnasPublicas} FROM private_documents
       WHERE ($1::uuid IS NULL OR student_id=$1)
       ORDER BY created_at DESC, id DESC`,
      [studentId ?? null],
    )).rows;
  }

  async buscar(id: string): Promise<DocumentoAlmacenado | undefined> {
    return (await this.sql.query<DocumentoAlmacenado>(
      `SELECT ${columnasPublicas}, object_key AS "objectKey"
       FROM private_documents WHERE id=$1`,
      [id],
    )).rows[0];
  }
}
