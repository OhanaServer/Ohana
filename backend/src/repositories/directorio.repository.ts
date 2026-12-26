import type { PoolClient } from 'pg';
import type { Curso, Docente, Estudiante } from '../entities/domain';
import type { DirectorioRepository } from '../ports/output';

const estudiantes = `SELECT s.id, s.alias, s.course_id AS "cursoId", c.name AS "cursoNombre"
  FROM students s JOIN courses c ON c.institution_id=s.institution_id AND c.id=s.course_id`;
const orden = 'ORDER BY s.alias, s.id';

export class PgDirectorio implements DirectorioRepository {
  constructor(private readonly sql: PoolClient) {}

  async cursos() {
    return (await this.sql.query<Curso>(
      'SELECT id, name AS nombre, age_segment FROM courses WHERE app_is_member() ORDER BY name, id',
    )).rows;
  }

  async docentes() {
    return (await this.sql.query<Docente>(
      'SELECT id, display_name AS nombre FROM directory_teachers ORDER BY display_name NULLS LAST, id',
    )).rows;
  }

  async cursoVisible(id: string) {
    return (await this.sql.query('SELECT 1 FROM courses WHERE id=$1 AND app_is_member()', [id])).rowCount === 1;
  }

  async estudiantes(cursoId?: string) {
    return (await this.sql.query<Estudiante>(
      `${estudiantes} WHERE ($1::uuid IS NULL OR s.course_id=$1) ${orden}`, [cursoId ?? null],
    )).rows;
  }

  async asignados() {
    // Una asignación por materia no debe multiplicar las filas de un mismo curso.
    return (await this.sql.query<Estudiante>(
      `${estudiantes} WHERE EXISTS (
        SELECT 1 FROM teacher_assignments a
        WHERE a.institution_id=s.institution_id AND a.course_id=s.course_id AND a.teacher_id=app_user_id()
      ) ${orden}`,
    )).rows;
  }
}
