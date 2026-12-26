import { Inject, Injectable } from '@nestjs/common';
import { ErrorDominio } from '../entities/errores';
import type { Adulto, CambioPerfil, Consentimiento, Decision, Finalidad, NuevoPerfil, Perfil } from '../entities/domain';
import { TRANSACCIONES, type CrisisRepository, type PerfilesRepository, type Transacciones } from '../ports/output';

export const aviso = {
  version: '1.0.0',
  alcance: 'Orientación educativa. No ofrece diagnóstico ni sustituye la atención profesional.',
  finalidades: {
    REGISTRO_ABC: 'Guardar alias, edad, observaciones y valoraciones para priorizar apoyos de este perfil.',
    INTERVENCION: 'Permitir al docente o psicólogo elegido registrar episodios y valorar los propios.',
    HISTORIAL: 'Permitir al psicólogo elegido consultar el historial y las valoraciones.',
  },
  acceso: 'La familia titular gestiona el perfil. Cada permiso adicional empieza desactivado.',
  retiro: 'Puedes retirar permisos en consentimientos. El retiro bloquea usos futuros y conserva la constancia y los registros previos. La ayuda local sigue disponible.',
};

type Uso = Exclude<Finalidad, 'REGISTRO_ABC'>;

function titular(adulto: Adulto, perfil: Perfil) {
  return adulto.rol === 'FAMILIA' && adulto.id === perfil.familiaId;
}

function admite(adulto: Adulto, uso: Uso) {
  return adulto.rol === 'PSICOLOGO' || (uso === 'INTERVENCION' && adulto.rol === 'DOCENTE');
}

function vigente(c: Pick<Consentimiento, 'version' | 'decision'>) {
  return c.decision === 'ACEPTAR' && c.version === aviso.version;
}

// El repositorio devuelve la última decisión por destinatario y finalidad, de reciente a antigua.
export function permite(adulto: Adulto, perfil: Perfil, uso: Uso, ultimas: Consentimiento[]) {
  const base = ultimas.findIndex(c => c.finalidad === 'REGISTRO_ABC' && c.destinatarioId === perfil.familiaId);
  if (base < 0 || !vigente(ultimas[base]!)) return false;
  if (titular(adulto, perfil)) return true;
  // Al renovar el consentimiento base no se reactivan permisos anteriores.
  return admite(adulto, uso) && ultimas.slice(0, base).some(c =>
    c.destinatarioId === adulto.id && c.finalidad === uso && vigente(c));
}

function validarPerfil(datos: CambioPerfil) {
  if (!Number.isInteger(datos.edad) || datos.edad < 3 || datos.edad > 8) throw new ErrorDominio('datos');
}

function validarVersion(version: string) {
  if (version !== aviso.version) throw new ErrorDominio('conflicto');
}

@Injectable()
export class PerfilesService {
  constructor(@Inject(TRANSACCIONES) private readonly db: Transacciones) {}

  listar(adulto: Adulto) {
    if (adulto.rol !== 'FAMILIA') throw new ErrorDominio('permiso');
    return this.db.ejecutar(async ({ perfiles }) => {
      const filas = await perfiles.listar(adulto.id);
      return filas.filter(vigente).map(({ id, familiaId, alias, edad }) => ({ id, familiaId, alias, edad }));
    });
  }

  crear(adulto: Adulto, datos: NuevoPerfil) {
    if (adulto.rol !== 'FAMILIA') throw new ErrorDominio('permiso');
    validarPerfil(datos);
    validarVersion(datos.consentimiento.version);
    return this.db.ejecutar(async ({ perfiles }) => {
      const perfil = await perfiles.crear(adulto.id, datos.alias, datos.edad);
      await perfiles.guardarConsentimiento({
        perfilId: perfil.id, finalidad: 'REGISTRO_ABC', autorizanteId: adulto.id,
        destinatarioId: adulto.id, ...datos.consentimiento,
      });
      return perfil;
    });
  }

  private gestionar<T>(adulto: Adulto, id: string, fn: (r: PerfilesRepository, p: Perfil) => Promise<T>) {
    return this.db.ejecutar(async ({ perfiles }) => {
      const perfil = await perfiles.bloquear(id);
      if (!perfil || !titular(adulto, perfil)) throw new ErrorDominio('permiso');
      return fn(perfiles, perfil);
    });
  }

  consultar(adulto: Adulto, id: string) {
    return this.gestionar(adulto, id, async (repo, perfil) => {
      const ultimas = await repo.decisiones(id, [adulto.id]);
      if (!permite(adulto, perfil, 'INTERVENCION', ultimas)) throw new ErrorDominio('permiso');
      return perfil;
    });
  }

  actualizar(adulto: Adulto, id: string, datos: CambioPerfil) {
    validarPerfil(datos);
    return this.gestionar(adulto, id, async (repo, perfil) => {
      const ultimas = await repo.decisiones(id, [adulto.id]);
      if (!permite(adulto, perfil, 'INTERVENCION', ultimas)) throw new ErrorDominio('permiso');
      return repo.actualizar(id, datos.alias, datos.edad);
    });
  }

  decisiones(adulto: Adulto, id: string) {
    return this.gestionar(adulto, id, repo => repo.decisiones(id));
  }

  decidir(adulto: Adulto, datos: Decision) {
    const { perfilId, finalidad, destinatarioId, decision, version } = datos;
    return this.gestionar(adulto, perfilId, async (repo, perfil) => {
      validarVersion(version);
      const ultimas = await repo.decisiones(perfilId, [adulto.id, destinatarioId]);
      if (finalidad === 'REGISTRO_ABC') {
        if (destinatarioId !== adulto.id) throw new ErrorDominio('datos');
      } else {
        const destino = await repo.adulto(destinatarioId);
        if (!destino || !admite(destino, finalidad)) throw new ErrorDominio('datos');
        if (decision === 'ACEPTAR' && !permite(adulto, perfil, finalidad, ultimas)) throw new ErrorDominio('permiso');
      }
      return repo.guardarConsentimiento({ ...datos, autorizanteId: adulto.id });
    });
  }

  autorizaciones(adulto: Adulto, id: string) {
    return this.db.ejecutar(async ({ perfiles }) => {
      const perfil = await perfiles.bloquear(id);
      if (!perfil) throw new ErrorDominio('permiso');
      const ultimas = await perfiles.decisiones(id, [perfil.familiaId, adulto.id]);
      const intervencion = permite(adulto, perfil, 'INTERVENCION', ultimas);
      const historial = permite(adulto, perfil, 'HISTORIAL', ultimas);
      if (!intervencion && !historial) throw new ErrorDominio('permiso');
      return { intervencion, historial };
    });
  }

  // Mantener el bloqueo del perfil hasta terminar el caso de uso evita carreras con el retiro.
  autorizado<T>(adulto: Adulto, id: string, uso: Uso, fn: (repo: CrisisRepository) => Promise<T>) {
    return this.db.ejecutar(async ({ perfiles, crisis }) => {
      const perfil = await perfiles.bloquear(id);
      if (!perfil) throw new ErrorDominio('permiso');
      const ultimas = await perfiles.decisiones(id, [perfil.familiaId, adulto.id]);
      if (!permite(adulto, perfil, uso, ultimas)) throw new ErrorDominio('permiso');
      return fn(crisis);
    });
  }
}
