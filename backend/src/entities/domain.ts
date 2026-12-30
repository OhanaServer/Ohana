export const rolesV1 = ['FAMILIA', 'DOCENTE', 'PSICOLOGO'] as const;
export const rolesInstitucionales = ['REPRESENTANTE', 'DOCENTE', 'DECE_INCLUSION'] as const;
export const roles = [...rolesV1, 'REPRESENTANTE', 'DECE_INCLUSION'] as const;
export const finalidades = ['REGISTRO_ABC', 'INTERVENCION', 'HISTORIAL'] as const;
export const finalidadesAnalisis = ['ANALISIS_LOCAL', 'ANALISIS_EXTERNO_IA'] as const;
export const decisiones = ['ACEPTAR', 'RECHAZAR', 'RETIRAR'] as const;
export const valoraciones = ['SI', 'PARCIAL', 'NO'] as const;
export const antecedentes = ['RUIDO', 'CAMBIO', 'ESPERA', 'OTRO'] as const;
export const conductas = ['LLANTO', 'SE_CUBRE_LOS_OIDOS', 'SE_ALEJA', 'OTRA'] as const;
export const consecuencias = ['PAUSA', 'MENOS_RUIDO', 'ACOMPANAMIENTO', 'OTRA'] as const;
export const vozPcm = { hz: 16000, bytesMaximos: 8 * 16000 * 2 } as const;

export type Rol = typeof roles[number];
export type Finalidad = typeof finalidades[number];
export type FinalidadAnalisis = typeof finalidadesAnalisis[number];
export type Efectividad = typeof valoraciones[number];
export interface Adulto { id: string; rol: Rol }
export interface ContextoAutenticado { readonly userId: string; readonly institutionId: string; readonly role: Rol }
export interface Pauta { materia: string | null; pauta: string }
export interface Cuenta extends Adulto { clave: string }
export interface Perfil { id: string; familiaId: string; alias: string; edad: number }
export const tramos = ['INFANTIL', 'ADOLESCENTE'] as const;
export interface Curso { id: string; nombre: string; age_segment: typeof tramos[number] }
export interface Docente { id: string; nombre: string | null }
export interface Estudiante { id: string; alias: string; cursoId: string; cursoNombre: string }
export interface Consentimiento {
  perfilId: string;
  autorizanteId: string;
  destinatarioId: string;
  finalidad: Finalidad | FinalidadAnalisis;
  version: string;
  decision: typeof decisiones[number];
  momento: Date;
}
export interface ABC {
  antecedente: typeof antecedentes[number];
  conducta: typeof conductas[number];
  consecuencia: typeof consecuencias[number];
}
export interface Recurso { tecnica: string; video: string; guia: string }
export interface Episodio extends ABC {
  perfilId: string;
  id: string;
  autorId: string;
  momento: Date;
  tecnica: string;
  video: string;
  efectividad: Efectividad | null;
  valoradaEn: Date | null;
  cerradoEn: Date | null;
}
export interface Conteo { tecnica: string; efectividad: Efectividad | null; cantidad: number }

// Entradas de los casos de uso. El adaptador HTTP convierte y valida los DTO.
export type Credenciales = { correo: string; clave: string };
export type Alta = Credenciales & Pick<Adulto, 'rol'>;
export type CambioPerfil = Pick<Perfil, 'alias' | 'edad'>;
export type NuevoPerfil = CambioPerfil & { consentimiento: { version: string; decision: 'ACEPTAR' } };
export type Decision = Omit<Consentimiento, 'momento' | 'autorizanteId' | 'finalidad'> & { finalidad: Finalidad };
export type DecisionAnalisis = Pick<Decision, 'destinatarioId' | 'decision' | 'version'>;
export type Categoria = 'AMBIENTE' | 'TRANSICIONES' | 'TIEMPOS';
export type Grado = 1 | 2 | 3;
export interface Observacion { id: string; ninoId: string; autorId: string; texto: string; fecha: Date }
export interface CamposDiac { objetivo: string; estrategia: string; evaluacion: string; apoyo: string }
export interface DiacValidado {
  expedienteId: string;
  grado: Grado;
  campos: CamposDiac;
  estado: 'VALIDADO_DECE';
  version: number;
  validadoEn: Date;
}
export interface ReporteBasico { total: number; si: number; parcial: number; no: number; sinValoracion: number }
export type Seleccion = ABC & Pick<Episodio, 'perfilId'>;
export type Paginacion = { limite: number; desde: number };
