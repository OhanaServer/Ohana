import type { PoolClient } from 'pg';
import { roles, type Adulto, type Consentimiento, type Pauta, type Perfil } from '../entities/domain';
import type { PerfilesRepository } from '../ports/output';

const perfil = 'id, familia_id AS "familiaId", alias, edad';
const campos = `perfil_id AS "perfilId", autorizante_id AS "autorizanteId",
  destinatario_id AS "destinatarioId", finalidad, version, decision, momento`;

export class PgPerfiles implements PerfilesRepository {
  constructor(private readonly sql: PoolClient) {}

  async tieneExpediente(id: string, expedienteId: string) {
    // clinical_dece_only y la vinculación al estudiante limitan la consulta. No leer notas.
    const consulta = await this.sql.query(
      'SELECT 1 FROM clinical_records WHERE student_id=$1 AND id=$2', [id, expedienteId],
    );
    return consulta.rowCount === 1;
  }

  async pautas(id: string) {
    // RLS limita la lectura al curso y materia asignados en esta institución.
    return (await this.sql.query<Pauta>(
      `SELECT subject AS materia, guidance AS pauta FROM classroom_guidelines
       WHERE student_id=$1 AND authorized ORDER BY subject NULLS FIRST, id`, [id],
    )).rows;
  }

  async listar(familia: string) {
    return (await this.sql.query<Perfil & Pick<Consentimiento, 'version' | 'decision'>>(
      `SELECT DISTINCT ON (p.id) p.id, p.familia_id AS "familiaId", p.alias, p.edad, c.version, c.decision
       FROM students p JOIN consentimientos_lopdp c ON c.perfil_id=p.id
       WHERE p.familia_id=$1 AND c.destinatario_id=$1 AND c.finalidad='REGISTRO_ABC'
       ORDER BY p.id, c.secuencia DESC`, [familia],
    )).rows;
  }

  async crear(familia: string, alias: string, edad: number) {
    return (await this.sql.query<Perfil>(
      `INSERT INTO students (familia_id,alias,edad,course_id)
       VALUES ($1,$2,$3,(SELECT id FROM courses WHERE intake)) RETURNING ${perfil}`,
      [familia, alias, edad],
    )).rows[0]!;
  }

  async actualizar(id: string, alias: string, edad: number) {
    return (await this.sql.query<Perfil>(
      `UPDATE students SET alias=$2,edad=$3 WHERE id=$1 RETURNING ${perfil}`, [id, alias, edad],
    )).rows[0]!;
  }

  async bloquear(id: string) {
    return (await this.sql.query<Perfil>(
      `SELECT ${perfil} FROM students WHERE id=$1 FOR UPDATE`, [id],
    )).rows[0];
  }

  async adulto(id: string) {
    // La familia busca solo al destinatario indicado al gestionar un consentimiento.
    await this.sql.query("SELECT set_config('app.lookup_user_id', $1, true)", [id]);
    const { rows } = await this.sql.query<Adulto>(
      'SELECT id,role AS rol FROM users WHERE id=$1 AND role=ANY($2::text[])', [id, roles],
    );
    await this.sql.query("SELECT set_config('app.lookup_user_id', '', true)");
    return rows[0];
  }

  async guardarConsentimiento(datos: Omit<Consentimiento, 'momento'>) {
    return (await this.sql.query<Consentimiento>(
      `INSERT INTO consentimientos_lopdp (perfil_id,autorizante_id,destinatario_id,finalidad,version,decision)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${campos}`,
      [datos.perfilId, datos.autorizanteId, datos.destinatarioId, datos.finalidad, datos.version, datos.decision],
    )).rows[0]!;
  }

  async decisiones(perfilId: string, destinatarios?: string[]) {
    if (!destinatarios) {
      return (await this.sql.query<Consentimiento>(
        `SELECT ${campos} FROM consentimientos_lopdp WHERE perfil_id=$1 ORDER BY secuencia DESC`, [perfilId],
      )).rows;
    }
    return (await this.sql.query<Consentimiento>(
      `SELECT ${campos} FROM (
         SELECT DISTINCT ON (destinatario_id,finalidad) * FROM consentimientos_lopdp
         WHERE perfil_id=$1 AND destinatario_id=ANY($2::uuid[])
         ORDER BY destinatario_id,finalidad,secuencia DESC
       ) recientes ORDER BY secuencia DESC`, [perfilId, destinatarios],
    )).rows;
  }
}
