import type { PoolClient } from 'pg';
import type { ABC, Conteo, Efectividad, Episodio, Recurso } from '../entities/domain';
import type { CrisisRepository } from '../ports/output';

const campos = `id, perfil_id AS "perfilId", autor_id AS "autorId", momento, antecedente, conducta,
  consecuencia, tecnica, video_object_key AS video, efectividad, valorada_en AS "valoradaEn"`;

export class PgCrisis implements CrisisRepository {
  constructor(private readonly sql: PoolClient) {}

  async registrar(perfilId: string, autor: string, abc: ABC, recurso: Recurso, clave?: string) {
    return (await this.sql.query<Episodio>(
      `INSERT INTO registros_crisis_abc
       (perfil_id,autor_id,antecedente,conducta,consecuencia,tecnica,video_object_key,clave_reenvio)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${campos}`,
      [perfilId, autor, abc.antecedente, abc.conducta, abc.consecuencia, recurso.tecnica, recurso.video, clave],
    )).rows[0]!;
  }

  async reenviado(perfilId: string, autor: string, clave: string) {
    return (await this.sql.query<Episodio>(
      `SELECT ${campos} FROM registros_crisis_abc WHERE perfil_id=$1 AND autor_id=$2 AND clave_reenvio=$3`,
      [perfilId, autor, clave],
    )).rows[0];
  }

  async buscar(perfilId: string, id: string) {
    return (await this.sql.query<Episodio>(
      `SELECT ${campos} FROM registros_crisis_abc WHERE perfil_id=$1 AND id=$2`, [perfilId, id],
    )).rows[0];
  }

  async valorar(perfilId: string, id: string, valor: Efectividad) {
    return (await this.sql.query<Episodio>(
      `UPDATE registros_crisis_abc SET efectividad=$3, valorada_en=clock_timestamp()
       WHERE perfil_id=$1 AND id=$2 RETURNING ${campos}`, [perfilId, id, valor],
    )).rows[0]!;
  }

  async conteos(perfilId: string) {
    return (await this.sql.query<Conteo>(
      `SELECT tecnica, efectividad, count(*)::int AS cantidad FROM registros_crisis_abc
       WHERE perfil_id=$1 AND efectividad IS NOT NULL GROUP BY tecnica, efectividad`, [perfilId],
    )).rows;
  }

  async historial(perfilId: string, limite: number, desde: number) {
    return (await this.sql.query<Episodio>(
      `SELECT ${campos} FROM registros_crisis_abc WHERE perfil_id=$1
       ORDER BY momento DESC,id DESC LIMIT $2 OFFSET $3`, [perfilId, limite, desde],
    )).rows;
  }
}
