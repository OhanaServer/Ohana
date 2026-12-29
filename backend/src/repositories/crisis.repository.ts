import type { PoolClient } from 'pg';
import type { ABC, Conteo, Efectividad, Episodio, Recurso } from '../entities/domain';
import type { AlmacenamientoVideoPort, CrisisRepository } from '../ports/output';

const campos = `id, perfil_id AS "perfilId", autor_id AS "autorId", momento, antecedente, conducta,
  consecuencia, tecnica, efectividad, valorada_en AS "valoradaEn",
  COALESCE(cerrado_en, valorada_en) AS "cerradoEn"`;

export class PgCrisis implements CrisisRepository {
  constructor(private readonly sql: PoolClient, private readonly catalogo: AlmacenamientoVideoPort) {}

  private async episodios(sql: string, params: unknown[]) {
    const { rows } = await this.sql.query<Omit<Episodio, 'video'>>(sql, params);
    return rows.map(e => {
      const recurso = this.catalogo.catalogo().find(r => r.tecnica === e.tecnica);
      if (!recurso) throw new Error('Técnica histórica ausente del catálogo local');
      return { ...e, video: recurso.video };
    });
  }

  async registrar(perfilId: string, autor: string, abc: ABC, recurso: Recurso, clave?: string) {
    return (await this.episodios(
      `INSERT INTO registros_crisis_abc
       (perfil_id,autor_id,antecedente,conducta,consecuencia,tecnica,clave_reenvio)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${campos}`,
      [perfilId, autor, abc.antecedente, abc.conducta, abc.consecuencia, recurso.tecnica, clave],
    ))[0]!;
  }

  async reenviado(perfilId: string, autor: string, clave: string) {
    return (await this.episodios(
      `SELECT ${campos} FROM registros_crisis_abc WHERE perfil_id=$1 AND autor_id=$2 AND clave_reenvio=$3`,
      [perfilId, autor, clave],
    ))[0];
  }

  async buscar(perfilId: string, id: string) {
    return (await this.episodios(
      `SELECT ${campos} FROM registros_crisis_abc WHERE perfil_id=$1 AND id=$2`, [perfilId, id],
    ))[0];
  }

  async cerrar(perfilId: string, id: string, valor: Efectividad | null) {
    return (await this.episodios(
      `UPDATE registros_crisis_abc SET efectividad=$3, cerrado_en=statement_timestamp(),
         valorada_en=CASE WHEN $3::text IS NOT NULL THEN statement_timestamp() END
       WHERE perfil_id=$1 AND id=$2 RETURNING ${campos}`, [perfilId, id, valor],
    ))[0];
  }

  async conteos(perfilId: string) {
    return (await this.sql.query<Conteo>(
      `SELECT tecnica, efectividad, count(*)::int AS cantidad FROM registros_crisis_abc
       WHERE perfil_id=$1 AND efectividad IS NOT NULL GROUP BY tecnica, efectividad`, [perfilId],
    )).rows;
  }

  async historial(perfilId: string, limite: number, desde: number) {
    return this.episodios(
      `SELECT ${campos} FROM registros_crisis_abc WHERE perfil_id=$1
       ORDER BY momento DESC,id DESC LIMIT $2 OFFSET $3`, [perfilId, limite, desde],
    );
  }
}
