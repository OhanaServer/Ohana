import { DatabaseError, type PoolClient } from 'pg';
import type { DocumentoAlmacenado, DocumentoPrivado, TipoDocumento } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import type { DocumentosRepository } from '../ports/output';

const columnasPublicas = `id, student_id AS "studentId", content_type AS "contentType",
  size_bytes AS "sizeBytes", sha256, created_at AS "createdAt"`;

// Todas las consultas operan dentro de conContexto; FORCE RLS restringe lectura y registro a la institución actual.
export class PgDocumentos implements DocumentosRepository {
  constructor(private readonly sql: PoolClient) {}

  async historialVigente(id: string): Promise<boolean> {
    // La función consulta students bajo RLS y las últimas decisiones de la familia.
    const { rows } = await this.sql.query<{ vigente: boolean }>(
      "SELECT app_role() = 'DECE_INCLUSION' AND app_permiso_aula($1, false) AS vigente", [id],
    );
    return rows[0]?.vigente === true;
  }

  async reservarCarga(): Promise<string> {
    const { rows } = await this.sql.query<{ object_key: string }>(
      'INSERT INTO pending_document_uploads (institution_id) VALUES (DEFAULT) RETURNING object_key',
    );
    return rows[0]!.object_key;
  }

  // El DELETE se revierte si falla el INSERT del documento o el borrado en MinIO.
  async tomarCarga(objectKey: string): Promise<boolean> {
    return (await this.sql.query('DELETE FROM pending_document_uploads WHERE object_key=$1', [objectKey])).rowCount === 1;
  }

  async tomarCargaVencida(): Promise<string | undefined> {
    const { rows } = await this.sql.query<{ object_key: string }>(
      `DELETE FROM pending_document_uploads WHERE object_key = (
         SELECT object_key FROM pending_document_uploads
         WHERE created_at < now() - interval '15 minutes'
         ORDER BY created_at LIMIT 1
       ) RETURNING object_key`,
    );
    return rows[0]?.object_key;
  }

  async registrar(datos: {
    objectKey: string;
    studentId: string | null;
    contentType: TipoDocumento;
    sizeBytes: number;
    sha256: string;
    uploadedBy: string;
  }): Promise<DocumentoPrivado> {
    try {
      return (await this.sql.query<DocumentoPrivado>(
        `INSERT INTO private_documents (student_id, object_key, content_type, size_bytes, sha256, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING ${columnasPublicas}`,
        [datos.studentId, datos.objectKey, datos.contentType, datos.sizeBytes, datos.sha256, datos.uploadedBy],
      )).rows[0]!;
    } catch (error) {
      if (error instanceof DatabaseError && error.code === '42501') throw new ErrorDominio('permiso');
      if (error instanceof DatabaseError && error.code === '23505') throw new ErrorDominio('conflicto');
      throw error;
    }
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
