import { Inject, Injectable } from '@nestjs/common';
import { ErrorDominio } from '../entities/errores';
import type {
  Adulto, CambioPerfil, Consentimiento, Decision, DecisionAnalisis, DiacValidado, Finalidad, FinalidadAnalisis,
  NuevoPerfil, Paginacion, Perfil,
} from '../entities/domain';
import { TRANSACCIONES, type CrisisRepository, type PerfilesRepository, type Transacciones } from '../ports/output';

export const aviso = {
  version: '1.1.0',
  alcance: 'Orientación educativa. No ofrece diagnóstico ni sustituye la atención profesional.',
  finalidades: {
    REGISTRO_ABC: 'Guardar alias, edad, observaciones y valoraciones para priorizar apoyos de este perfil.',
    INTERVENCION: 'Permitir al docente o psicólogo elegido registrar episodios y valorar los propios. El docente asignado también podrá leer las pautas de aula autorizadas para su materia.',
    HISTORIAL: 'Permitir a la persona elegida de psicología o DECE/Inclusión consultar el historial ABC y las valoraciones.',
  },
  acceso: 'La familia o representante titular gestiona el perfil. Cada permiso adicional empieza desactivado.',
  retiro: 'Puedes retirar permisos en consentimientos. El retiro bloquea usos futuros y conserva la constancia y los registros previos. La ayuda local sigue disponible.',
};

type Uso = Exclude<Finalidad, 'REGISTRO_ABC'>;

export const avisoAnalisis = {
  version: '1.0.0',
  finalidad: 'ANALISIS_LOCAL',
  alcance: 'Preparar un borrador educativo local con una categoría recurrente de los últimos 20 registros ABC. Requiere revisión humana.',
  acceso: 'Solo psicología o DECE/Inclusión con historial y permiso específico. Sin envío externo ni exportación.',
  retiro: 'La familia puede rechazar o retirar este permiso. Se conservan las decisiones y la ayuda inmediata sigue disponible.',
} as const;

export const avisoAnalisisExterno = {
  version: '1.0.0',
  finalidad: 'ANALISIS_EXTERNO_IA',
  alcance: 'Enviar únicamente una categoría pedagógica general anonimizada (AMBIENTE, TRANSICIONES o TIEMPOS) a un proveedor externo de IA para preparar un borrador educativo. No envía datos personales, audios, imágenes ni documentos. Requiere revisión humana.',
  acceso: 'Opcional y desactivado por defecto. Solo psicología o DECE/Inclusión con historial vigente y esta autorización explícita adicional, independiente de ANALISIS_LOCAL. Sin exportación.',
  retiro: 'La familia o representante puede rechazar o retirar este permiso en cualquier momento. El retiro bloquea envíos externos futuros y conserva las decisiones, la ayuda local de crisis y el reporte básico.',
} as const;

export const avisosAnalisis = {
  ANALISIS_LOCAL: avisoAnalisis,
  ANALISIS_EXTERNO_IA: avisoAnalisisExterno,
} as const;

function representa(adulto: Adulto) {
  return adulto.rol === 'FAMILIA' || adulto.rol === 'REPRESENTANTE';
}

function titular(adulto: Adulto, perfil: Perfil) {
  return perfil.familiaId !== null && representa(adulto) && adulto.id === perfil.familiaId;
}

function admite(adulto: Adulto, uso: Uso) {
  return adulto.rol === 'PSICOLOGO' || (uso === 'INTERVENCION' && adulto.rol === 'DOCENTE')
    || (uso === 'HISTORIAL' && adulto.rol === 'DECE_INCLUSION');
}

// El registro base no cambió en 1.1.0. Las delegaciones anteriores no se amplían.
function registroVigente(c: Pick<Consentimiento, 'version' | 'decision'>) {
  return c.decision === 'ACEPTAR' && (c.version === aviso.version || c.version === '1.0.0');
}

// El repositorio devuelve la última decisión por destinatario y finalidad, de reciente a antigua.
export function permite(adulto: Adulto, perfil: Perfil, uso: Uso, ultimas: Consentimiento[]) {
  if (!perfil.familiaId) return false;
  const base = ultimas.findIndex(c => c.finalidad === 'REGISTRO_ABC' && c.destinatarioId === perfil.familiaId
    && c.autorizanteId === perfil.familiaId && c.perfilId === perfil.id);
  if (base < 0 || !registroVigente(ultimas[base]!)) return false;
  if (titular(adulto, perfil)) return true;
  // Al renovar el consentimiento base no se reactivan permisos anteriores.
  const permiso = ultimas.slice(0, base).find(c => c.perfilId === perfil.id && c.autorizanteId === perfil.familiaId
    && c.destinatarioId === adulto.id && c.finalidad === uso);
  return admite(adulto, uso) && permiso?.decision === 'ACEPTAR' && permiso.version === aviso.version;
}

export function permiteAnalisis(
  adulto: Adulto,
  perfil: Perfil,
  ultimas: Consentimiento[],
  finalidad: FinalidadAnalisis = 'ANALISIS_LOCAL',
) {
  if (!perfil.familiaId || !admite(adulto, 'HISTORIAL') || !permite(adulto, perfil, 'HISTORIAL', ultimas)) return false;
  // La última delegación de historial debe ser anterior al permiso específico.
  const propias = ultimas.filter(c => c.destinatarioId === adulto.id && c.perfilId === perfil.id
    && c.autorizanteId === perfil.familiaId && (c.finalidad === 'HISTORIAL' || c.finalidad === finalidad));
  const [ultima] = propias;
  return ultima?.finalidad === finalidad && ultima.version === avisosAnalisis[finalidad].version
    && ultima.decision === 'ACEPTAR';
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
    if (!representa(adulto)) throw new ErrorDominio('permiso');
    return this.db.ejecutar(async ({ perfiles }) => {
      const filas = await perfiles.listar(adulto.id);
      return filas.filter(registroVigente).map(({ id, familiaId, alias, edad }) => ({ id, familiaId, alias, edad }));
    });
  }

  crear(adulto: Adulto, datos: NuevoPerfil) {
    if (!representa(adulto)) throw new ErrorDominio('permiso');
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
    return this.gestionar(adulto, id, async repo =>
      (await repo.decisiones(id)).filter(c => c.finalidad !== 'ANALISIS_LOCAL' && c.finalidad !== 'ANALISIS_EXTERNO_IA'));
  }

  decisionesAnalisis(adulto: Adulto, id: string, finalidad: FinalidadAnalisis = 'ANALISIS_LOCAL') {
    return this.gestionar(adulto, id, async repo =>
      (await repo.decisiones(id)).filter(c => c.finalidad === finalidad));
  }

  decidirAnalisis(adulto: Adulto, id: string, datos: DecisionAnalisis, finalidad: FinalidadAnalisis = 'ANALISIS_LOCAL') {
    return this.gestionar(adulto, id, async (repo, perfil) => {
      if (datos.version !== avisosAnalisis[finalidad].version) throw new ErrorDominio('conflicto');
      const destino = await repo.adulto(datos.destinatarioId);
      if (!destino || !admite(destino, 'HISTORIAL')) throw new ErrorDominio('datos');
      if (datos.decision === 'ACEPTAR') {
        if (!perfil.familiaId) throw new ErrorDominio('permiso');
        const ultimas = await repo.decisiones(id, [perfil.familiaId, destino.id]);
        if (!permite(destino, perfil, 'HISTORIAL', ultimas)) throw new ErrorDominio('permiso');
      }
      return repo.guardarConsentimiento({
        ...datos, perfilId: id, autorizanteId: adulto.id, finalidad,
      });
    });
  }

  conPermisoAnalisis<T>(
    adulto: Adulto,
    id: string,
    fn: (repo: CrisisRepository, perfiles: PerfilesRepository) => Promise<T>,
    finalidad: FinalidadAnalisis = 'ANALISIS_LOCAL',
  ) {
    return this.db.ejecutar(async ({ perfiles, crisis }) => {
      const perfil = await perfiles.bloquear(id);
      if (!perfil?.familiaId) throw new ErrorDominio('permiso');
      const ultimas = await perfiles.decisiones(id, [perfil.familiaId, adulto.id]);
      if (!permiteAnalisis(adulto, perfil, ultimas, finalidad)) throw new ErrorDominio('permiso');
      return fn(crisis, perfiles);
    });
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

  private async permisos(repo: PerfilesRepository, adulto: Adulto, id: string) {
    const perfil = await repo.bloquear(id);
    if (!perfil?.familiaId) throw new ErrorDominio('permiso');
    const ultimas = await repo.decisiones(id, [perfil.familiaId, adulto.id]);
    return {
      intervencion: permite(adulto, perfil, 'INTERVENCION', ultimas),
      historial: permite(adulto, perfil, 'HISTORIAL', ultimas),
    };
  }

  autorizaciones(adulto: Adulto, id: string) {
    return this.db.ejecutar(async ({ perfiles }) => {
      const { intervencion, historial } = await this.permisos(perfiles, adulto, id);
      if (!intervencion && !historial) throw new ErrorDominio('permiso');
      return { intervencion, historial };
    });
  }

  conDocente<T>(adulto: Adulto, id: string, fn: (repo: PerfilesRepository) => Promise<T>) {
    if (adulto.rol !== 'DOCENTE') throw new ErrorDominio('permiso');
    return this.db.ejecutar(async ({ perfiles }) => {
      if (!(await this.permisos(perfiles, adulto, id)).intervencion) throw new ErrorDominio('permiso');
      return fn(perfiles);
    });
  }

  private conDece<T>(adulto: Adulto, id: string, fn: (repo: PerfilesRepository) => Promise<T>) {
    if (adulto.rol !== 'DECE_INCLUSION') throw new ErrorDominio('permiso');
    return this.db.ejecutar(async ({ perfiles }) => {
      if (!(await this.permisos(perfiles, adulto, id)).historial) throw new ErrorDominio('permiso');
      return fn(perfiles);
    });
  }

  conAccesoAula<T>(adulto: Adulto, id: string, fn: (repo: PerfilesRepository) => Promise<T>) {
    return adulto.rol === 'DOCENTE' ? this.conDocente(adulto, id, fn) : this.conDece(adulto, id, fn);
  }

  crearObservacion(adulto: Adulto, id: string, texto: string) {
    return this.conAccesoAula(adulto, id, repo => repo.crearObservacion(id, texto));
  }

  observaciones(adulto: Adulto, id: string, { limite, desde }: Paginacion) {
    return this.conAccesoAula(adulto, id, repo => repo.observaciones(id, limite, desde));
  }

  expedientes(adulto: Adulto, id: string) {
    return this.conDece(adulto, id, repo => repo.expedientes(id));
  }

  validarDiac(adulto: Adulto, id: string, datos: Pick<DiacValidado, 'expedienteId' | 'grado' | 'campos'>) {
    if (adulto.rol !== 'DECE_INCLUSION') throw new ErrorDominio('permiso');
    // Serializar la versión por perfil y revisar los permisos dentro de la misma transacción.
    return this.db.ejecutar(async ({ perfiles }) => {
      const perfil = await perfiles.bloquear(id);
      if (!perfil?.familiaId) throw new ErrorDominio('permiso');
      const ultimas = await perfiles.decisiones(id, [perfil.familiaId, adulto.id]);
      if (!permiteAnalisis(adulto, perfil, ultimas, 'ANALISIS_LOCAL')
        && !permiteAnalisis(adulto, perfil, ultimas, 'ANALISIS_EXTERNO_IA')) throw new ErrorDominio('permiso');
      if (!(await perfiles.tieneExpediente(id, datos.expedienteId))) throw new ErrorDominio('ausente');
      return perfiles.validarDiac(id, datos.expedienteId, datos.grado, datos.campos);
    });
  }

  pautas(adulto: Adulto, id: string) {
    return this.conDocente(adulto, id, repo => repo.pautas(id));
  }

  // Mantener el bloqueo del perfil hasta terminar el caso de uso evita carreras con el retiro.
  autorizado<T>(adulto: Adulto, id: string, uso: Uso, fn: (repo: CrisisRepository) => Promise<T>) {
    return this.db.ejecutar(async ({ perfiles, crisis }) => {
      const permisos = await this.permisos(perfiles, adulto, id);
      if (!(uso === 'INTERVENCION' ? permisos.intervencion : permisos.historial)) throw new ErrorDominio('permiso');
      return fn(crisis);
    });
  }
}
