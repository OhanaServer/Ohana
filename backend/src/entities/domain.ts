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
// familiaId es nulo en estudiantes importados antes de vincular una cuenta titular; RLS falla cerrado en ese caso.
export interface Perfil { id: string; familiaId: string | null; alias: string; edad: number }
export const tramos = ['INFANTIL', 'ADOLESCENTE'] as const;
export interface Curso { id: string; nombre: string; age_segment: typeof tramos[number] }
export interface Docente { id: string; nombre: string | null }
export interface Estudiante { id: string; alias: string; cursoId: string; cursoNombre: string }
// Lista blanca cerrada para OH-43: excluye audio de crisis y grabaciones de menores.
export const tiposDocumentoPermitidos = [
  'application/pdf',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;
export type TipoDocumento = typeof tiposDocumentoPermitidos[number];
// Tope binario por documento (5 MiB) antes de codificar en base64; coincide con el CHECK de PostgreSQL.
export const TAMANO_MAXIMO_DOCUMENTO = 5 * 1024 * 1024;
// Proyección segura hacia la API: omite objectKey y nunca expone URLs públicas de MinIO.
export interface DocumentoPrivado {
  id: string;
  studentId: string | null;
  contentType: TipoDocumento;
  sizeBytes: number;
  sha256: string;
  createdAt: Date;
}
// Uso interno entre repositorio y servicio de descarga proxificada.
export interface DocumentoAlmacenado extends DocumentoPrivado {
  objectKey: string;
}
export const tiposImportacion = ['CSV', 'XLSX'] as const;
export type TipoImportacion = typeof tiposImportacion[number];
// Representación normalizada e independiente de las columnas reales del colegio.
export interface FilaEstudianteCanonica {
  fila: number;
  claveExterna: string;
  alias: string;
  edad: number;
  cursoNombre: string;
  familiaId: string | null;
}
export interface ErrorFilaImportacion {
  fila: number;
  campo: string;
  codigo: string;
  mensaje: string;
}
export interface VistaPreviaImportacion {
  totalFilas: number;
  validas: number;
  invalidas: number;
  duplicadasEnArchivo: number;
  yaRegistradas: number;
  errores: ErrorFilaImportacion[];
}
export interface ResultadoImportacion {
  importId: string;
  reintento: boolean;
  aceptados: number;
  yaRegistrados: number;
}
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

export const accionesAuditoria = [
  'ACCESO_HISTORIAL', 'ACCESO_PERFIL', 'ACCESO_DOCUMENTOS', 'ACCESO_ANALISIS',
  'ACCESO_DIAC', 'DECISION_CONSENTIMIENTO', 'DECISION_ANALISIS', 'SUPRESION_ARCO', 'ACCESO_HTTP',
] as const;
export const resultadosAuditoria = [
  'PERMITIDO', 'RECHAZADO_401', 'RECHAZADO_403', 'COMPLETADO', 'PARCIAL', 'ERROR',
] as const;
export type AccionAuditoria = typeof accionesAuditoria[number];
export type ResultadoAuditoria = typeof resultadosAuditoria[number];
export interface RegistroAuditoria {
  id: string;
  fecha: Date;
  accion: AccionAuditoria;
  resultado: ResultadoAuditoria;
  referenciaAuditoria: string;
  actorId: string | null;
  rol: Rol | null;
}
export interface ConteoEliminacionArco {
  diacValidaciones: number;
  expedientesClinicos: number;
  pautasAula: number;
  observacionesAula: number;
  episodiosAbc: number;
  documentos: number;
  importacionesMapa: number;
  consentimientos: number;
  perfiles: number;
}
export interface ResultadoSupresionArco {
  suprimido: true;
  referenciaAuditoria: string;
  eliminados: ConteoEliminacionArco & { objetosMinio: number };
}
