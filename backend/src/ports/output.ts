import type {
  ABC, AccionAuditoria, Adulto, Categoria, Consentimiento, Conteo, ConteoEliminacionArco, ContextoAutenticado,
  Cuenta, Curso, Docente, CamposDiac, DiacValidado, DocumentoAlmacenado, DocumentoPrivado, Efectividad,
  Episodio, Estudiante, FinalidadAnalisis, TipoImportacion, Grado, Observacion, Paginacion, Pauta, Perfil,
  Recurso, RegistroAuditoria, ReporteBasico, ResultadoAuditoria, Rol, TipoDocumento,
} from '../entities/domain';

export const IDENTIDAD = Symbol('IdentidadRepository');
export const TRANSACCIONES = Symbol('Transacciones');
export const VIDEOS = Symbol('AlmacenamientoVideoPort');
export const TOKENS = Symbol('Tokens');
export const MOTOR_ANALISIS = Symbol('MotorAnalisisIAPort');
export const DOCUMENTOS_STORAGE = Symbol('AlmacenamientoDocumentoPort');
export const VOZ_LOCAL = Symbol('VozLocalPort');
export const AUDITORIA = Symbol('AuditoriaPort');

export interface EntradaAuditoria {
  accion: AccionAuditoria;
  resultado: ResultadoAuditoria;
  referenciaAuditoria?: string;
  actor?: Adulto;
}

export interface AuditoriaPort {
  registrar(entrada: EntradaAuditoria): Promise<string>;
  listar(actor: Adulto, opciones: Paginacion & { referencia?: string }): Promise<RegistroAuditoria[]>;
}

export interface ResultadoEliminacionArco {
  objectKeys: string[];
  eliminados: ConteoEliminacionArco;
}

export interface ArcoRepository {
  suprimirPerfil(perfilId: string): Promise<ResultadoEliminacionArco>;
  encolarLimpiezaMinio(objectKey: string): Promise<void>;
}

export interface VozLocalPort {
  reconocer(pcm: Buffer, cancelacion: AbortSignal, modo?: 'libre'): Promise<unknown>;
}

export interface MotorAnalisisIAPort {
  analizar(categoria: Categoria, cancelacion: AbortSignal): Promise<unknown>;
}

export const MOTOR_LOCAL = Symbol('MotorLocal');
export const ES_ERROR_BD = Symbol('EsErrorBD');
export const LEER_FILAS = Symbol('LeerFilasImportacion');

export interface MotorConfigurado extends MotorAnalisisIAPort {
  readonly finalidad: FinalidadAnalisis;
  readonly timeoutMs: number;
}

export interface FilaMapeada {
  fila: number;
  claveExterna: string;
  alias: string;
  edadTexto: string;
  cursoNombre: string;
  familiaIdTexto: string;
}
export type LeerFilas = (contenido: Buffer, formato: TipoImportacion) => Promise<FilaMapeada[]>;

export interface Tokens {
  emitir(contexto: ContextoAutenticado): Promise<{ token: string; vence: Date }>;
  verificar(token: string): Promise<ContextoAutenticado>;
}

export interface IdentidadRepository {
  readonly institucion: string;
  registrar(correo: string, clave: string, rol: Rol): Promise<Adulto | undefined>;
  buscar(correo: string): Promise<Cuenta | undefined>;
  iniciar(id: string, huella: string, vence: Date): Promise<void>;
  autenticar(huella: string): Promise<Adulto | undefined>;
  cerrar(huella: string): Promise<void>;
}

export interface PerfilesRepository {
  crearObservacion(id: string, texto: string): Promise<Observacion>;
  observaciones(id: string, limite: number, desde: number): Promise<Observacion[]>;
  expedientes(id: string): Promise<{ expedienteId: string }[]>;
  validarDiac(id: string, expedienteId: string, grado: Grado, campos: CamposDiac): Promise<DiacValidado>;
  tieneExpediente(id: string, expedienteId: string): Promise<boolean>;
  pautas(id: string): Promise<Pauta[]>;
  listar(familia: string): Promise<(Perfil & Pick<Consentimiento, 'version' | 'decision'>)[]>;
  crear(familia: string, alias: string, edad: number): Promise<Perfil>;
  actualizar(id: string, alias: string, edad: number): Promise<Perfil>;
  bloquear(id: string): Promise<Perfil | undefined>;
  adulto(id: string): Promise<Adulto | undefined>;
  guardarConsentimiento(datos: Omit<Consentimiento, 'momento'>): Promise<Consentimiento>;
  decisiones(perfilId: string, destinatarios?: string[]): Promise<Consentimiento[]>;
}

export interface CrisisRepository {
  registrar(perfilId: string, autor: string, abc: ABC, recurso: Recurso, clave?: string): Promise<Episodio>;
  reenviado(perfilId: string, autor: string, clave: string): Promise<Episodio | undefined>;
  buscar(perfilId: string, id: string): Promise<Episodio | undefined>;
  cerrar(perfilId: string, id: string, valor: Efectividad | null): Promise<Episodio | undefined>;
  conteos(perfilId: string): Promise<Conteo[]>;
  antecedentesRecientes(perfilId: string): Promise<unknown[]>;
  reporteBasico(perfilId: string): Promise<ReporteBasico>;
  historial(perfilId: string, limite: number, desde: number): Promise<Episodio[]>;
}

export interface DirectorioRepository {
  cursos(): Promise<Curso[]>;
  docentes(): Promise<Docente[]>;
  cursoVisible(id: string): Promise<boolean>;
  estudiantes(cursoId?: string): Promise<Estudiante[]>;
  asignados(): Promise<Estudiante[]>;
}

export interface DocumentosRepository {
  historialVigente(id: string): Promise<boolean>;
  reservarCarga(): Promise<string>;
  tomarCarga(objectKey: string): Promise<boolean>;
  tomarCargaVencida(): Promise<string | undefined>;
  registrar(datos: {
    objectKey: string;
    studentId: string | null;
    contentType: TipoDocumento;
    sizeBytes: number;
    sha256: string;
    uploadedBy: string;
  }): Promise<DocumentoPrivado>;
  listar(studentId?: string): Promise<DocumentoPrivado[]>;
  buscar(id: string): Promise<DocumentoAlmacenado | undefined>;
}

export interface LoteImportacion {
  id: string;
  contentSha256: string;
  acceptedCount: number;
}

export interface ImportacionesRepository {
  cursosPorNombre(): Promise<Map<string, string | null>>;
  clavesExistentes(claves: string[]): Promise<Set<string>>;
  familiasExistentes(ids: string[]): Promise<Set<string>>;
  buscarLote(idempotencyKey: string): Promise<LoteImportacion | undefined>;
  crearLote(
    idempotencyKey: string,
    contentSha256: string,
    createdBy: string,
    acceptedCount: number,
  ): Promise<LoteImportacion | undefined>;
  insertarEstudianteImportado(datos: {
    importId: string;
    claveExterna: string;
    alias: string;
    edad: number;
    courseId: string;
    familiaId: string | null;
  }): Promise<string>;
}

export interface Repositorios {
  perfiles: PerfilesRepository;
  crisis: CrisisRepository;
  directorio: DirectorioRepository;
  documentos: DocumentosRepository;
  importaciones: ImportacionesRepository;
  arco: ArcoRepository;
}
export interface Transacciones {
  ejecutar<T>(operacion: (repos: Repositorios) => Promise<T>): Promise<T>;
}

export interface AlmacenamientoVideoPort {
  catalogo(): readonly Recurso[];
  contenido(clave: string): Buffer | undefined;
}

export interface AlmacenamientoDocumentoPort {
  guardar(clave: string, contenido: Buffer, contentType: TipoDocumento): Promise<void>;
  leer(clave: string): Promise<Buffer | undefined>;
  eliminar(clave: string): Promise<void>;
}
