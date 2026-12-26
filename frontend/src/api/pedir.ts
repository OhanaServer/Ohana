import { responderPrueba } from './prueba'

/** Todas las llamadas a /api/v1 pasan por aquí. Nunca usa cookies ni caché. */
export async function pedir(ruta: string, opciones: RequestInit): Promise<Response> {
  // Solo existe en desarrollo: al compilar, esta línea y los datos ficticios se eliminan.
  if (import.meta.env.DEV && import.meta.env.MODE === 'prueba') return responderPrueba(ruta, opciones)
  return fetch(`/api/v1/${ruta}`, { ...opciones, credentials: 'omit', cache: 'no-store' })
}
