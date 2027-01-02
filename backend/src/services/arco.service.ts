import { Inject, Injectable } from '@nestjs/common';
import type { Adulto, Paginacion, RegistroAuditoria, ResultadoSupresionArco } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import {
  AUDITORIA,
  DOCUMENTOS_STORAGE,
  TRANSACCIONES,
  type AlmacenamientoDocumentoPort,
  type AuditoriaPort,
  type Transacciones,
} from '../ports/output';

function esTitular(adulto: Adulto): boolean {
  return adulto.rol === 'FAMILIA' || adulto.rol === 'REPRESENTANTE';
}

@Injectable()
export class ArcoService {
  constructor(
    @Inject(TRANSACCIONES) private readonly db: Transacciones,
    @Inject(DOCUMENTOS_STORAGE) private readonly storage: AlmacenamientoDocumentoPort,
    @Inject(AUDITORIA) private readonly auditoria: AuditoriaPort,
  ) {}

  listarAuditoria(adulto: Adulto, opciones: Paginacion & { referencia?: string }): Promise<RegistroAuditoria[]> {
    if (adulto.rol !== 'DECE_INCLUSION') throw new ErrorDominio('permiso');
    return this.auditoria.listar(adulto, opciones);
  }

  async suprimir(adulto: Adulto, perfilId: string): Promise<ResultadoSupresionArco> {
    if (!esTitular(adulto)) throw new ErrorDominio('permiso');
    const resultado = await this.db.ejecutar(async ({ perfiles, arco }) => {
      const perfil = await perfiles.bloquear(perfilId);
      if (!perfil || perfil.familiaId !== adulto.id) throw new ErrorDominio('permiso');
      return arco.suprimirPerfil(perfilId);
    });

    let objetosMinio = 0;
    let falloMinio = false;
    for (const objectKey of resultado.objectKeys) {
      try {
        await this.storage.eliminar(objectKey);
        objetosMinio++;
      } catch {
        falloMinio = true;
        console.error({ evento: 'ARCO_MINIO_LIMPIEZA_PENDIENTE' });
      }
    }

    const referenciaAuditoria = await this.auditoria.registrar({
      accion: 'SUPRESION_ARCO',
      resultado: falloMinio ? 'PARCIAL' : 'COMPLETADO',
      actor: adulto,
    });

    return {
      suprimido: true,
      referenciaAuditoria,
      eliminados: {
        ...resultado.eliminados,
        objetosMinio,
      },
    };
  }
}
