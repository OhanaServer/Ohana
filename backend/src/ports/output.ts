import type {
  ABC, Adulto, Categoria, Consentimiento, Conteo, ContextoAutenticado, Cuenta, Curso, Docente,
  CamposDiac, DiacValidado, Efectividad, Episodio, Estudiante, Grado, Observacion, Pauta, Perfil, Recurso, ReporteBasico, Rol,
} from '../entities/domain';

export const IDENTIDAD = Symbol('IdentidadRepository');
export const TRANSACCIONES = Symbol('Transacciones');
export const VIDEOS = Symbol('AlmacenamientoVideoPort');
export const TOKENS = Symbol('Tokens');
export const MOTOR_ANALISIS = Symbol('MotorAnalisisIAPort');
export const VOZ_LOCAL = Symbol('VozLocalPort');

export interface VozLocalPort {
  reconocer(pcm: Buffer, cancelacion: AbortSignal, modo?: 'libre'): Promise<unknown>;
}

export interface MotorAnalisisIAPort {
  analizar(categoria: Categoria, cancelacion: AbortSignal): Promise<unknown>;
}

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

export interface Repositorios {
  perfiles: PerfilesRepository;
  crisis: CrisisRepository;
  directorio: DirectorioRepository;
}
export interface Transacciones {
  ejecutar<T>(operacion: (repos: Repositorios) => Promise<T>): Promise<T>;
}

export interface AlmacenamientoVideoPort {
  catalogo(): readonly Recurso[];
  contenido(clave: string): Buffer | undefined;
}
