import type { ABC, Adulto, Consentimiento, Conteo, Cuenta, Efectividad, Episodio, Perfil, Recurso, Rol } from '../entities/domain';

export const IDENTIDAD = Symbol('IdentidadRepository');
export const TRANSACCIONES = Symbol('Transacciones');
export const VIDEOS = Symbol('AlmacenamientoVideoPort');

export interface IdentidadRepository {
  registrar(correo: string, clave: string, rol: Rol): Promise<Adulto | undefined>;
  buscar(correo: string): Promise<Cuenta | undefined>;
  iniciar(id: string, huella: string, vence: Date): Promise<void>;
  autenticar(huella: string): Promise<Adulto | undefined>;
  cerrar(huella: string): Promise<void>;
}

export interface PerfilesRepository {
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
  valorar(perfilId: string, id: string, valor: Efectividad): Promise<Episodio>;
  conteos(perfilId: string): Promise<Conteo[]>;
  historial(perfilId: string, limite: number, desde: number): Promise<Episodio[]>;
}

export interface Repositorios { perfiles: PerfilesRepository; crisis: CrisisRepository }
export interface Transacciones {
  ejecutar<T>(operacion: (repos: Repositorios) => Promise<T>): Promise<T>;
}

export interface AlmacenamientoVideoPort {
  catalogo(): readonly Recurso[];
  contenido(clave: string): Buffer | undefined;
}
