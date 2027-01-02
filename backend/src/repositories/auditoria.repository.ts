import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Adulto, Paginacion, RegistroAuditoria } from '../entities/domain';
import type { AuditoriaPort, EntradaAuditoria } from '../ports/output';
import { conContexto, Database } from './database';

// Adaptador append-only de audit_logs. Nunca persiste audio, documentos, notas clínicas ni PII.
@Injectable()
export class PgAuditoria implements AuditoriaPort {
  constructor(private readonly db: Database) {}

  async registrar(entrada: EntradaAuditoria): Promise<string> {
    const referencia = entrada.referenciaAuditoria ?? randomUUID();
    await conContexto(this.db.pool, { institucion: this.db.institucion, actor: entrada.actor }, async sql => {
      await sql.query(
        `INSERT INTO audit_logs (accion, resultado, referencia_auditoria, actor_id, rol)
         VALUES ($1, $2, $3, $4, $5)`,
        [entrada.accion, entrada.resultado, referencia, entrada.actor?.id ?? null, entrada.actor?.rol ?? null],
      );
    });
    return referencia;
  }

  async listar(actor: Adulto, { limite, desde, referencia }: Paginacion & { referencia?: string }): Promise<RegistroAuditoria[]> {
    return conContexto(this.db.pool, { institucion: this.db.institucion, actor }, async sql => {
      const { rows } = await sql.query<RegistroAuditoria>(
        `SELECT id, fecha, accion, resultado, referencia_auditoria AS "referenciaAuditoria",
                actor_id AS "actorId", rol
         FROM audit_logs
         WHERE ($1::uuid IS NULL OR referencia_auditoria = $1)
         ORDER BY fecha DESC, id DESC
         LIMIT $2 OFFSET $3`,
        [referencia ?? null, limite, desde],
      );
      return rows;
    });
  }
}
