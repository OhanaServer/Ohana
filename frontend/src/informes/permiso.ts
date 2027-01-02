import { ErrorApi, type ClienteOhana } from '../api/cliente'

export type Permiso = 'permitido' | 'retirado' | 'conexion' | 'servidor' | 'sesion'
export type FalloPermiso = Extract<Permiso, 'conexion' | 'servidor'>

/**
 * Guardar un documento no comprueba el permiso HISTORIAL en el servidor, pero leer los expedientes sí: responde 403
 * si falta. Una lista vacía también es permiso. Quien llama descarta el resultado si canceló la señal.
 */
export async function comprobarPermiso(cliente: ClienteOhana, estudianteId: string, senal: AbortSignal): Promise<Permiso> {
  try {
    const { expedientes } = await cliente.expedientes(estudianteId, senal)
    return Array.isArray(expedientes) ? 'permitido' : 'servidor'
  } catch (e) {
    const tipo = e instanceof ErrorApi ? e.tipo : 'servidor'
    return tipo === 'sin-permiso' ? 'retirado' : tipo === 'sin-conexion' ? 'conexion' : tipo === 'sin-sesion' ? 'sesion' : 'servidor'
  }
}

export const FALLOS_PERMISO: Record<FalloPermiso, string> = {
  conexion: 'No hay conexión para comprobar el permiso.',
  servidor: 'No pudimos comprobar el permiso.',
}
