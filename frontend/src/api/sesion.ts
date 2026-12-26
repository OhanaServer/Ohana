import { responderPrueba } from './prueba'

// Contrato de OH-12: POST /api/v1/auth/institucional y POST /api/v1/auth/logout.
const ROLES = ['REPRESENTANTE', 'DOCENTE', 'DECE_INCLUSION'] as const

export type Rol = (typeof ROLES)[number]
export type Sesion = { id: string; rol: Rol; token: string; vence: string }
export type MotivoError = 'credenciales' | 'conexion' | 'servidor'
export type Resultado = { sesion: Sesion } | { error: MotivoError }

async function pedir(ruta: string, opciones: RequestInit): Promise<Response> {
  // Solo existe en desarrollo: al compilar, esta línea y las cuentas ficticias se eliminan.
  if (import.meta.env.DEV && import.meta.env.MODE === 'prueba') return responderPrueba(ruta, opciones)
  return fetch(`/api/v1/auth/${ruta}`, { ...opciones, credentials: 'omit', cache: 'no-store' })
}

function esSesion(datos: unknown): datos is Sesion {
  const s = datos as Partial<Sesion> | null
  return typeof s?.id === 'string' && typeof s.token === 'string' && s.token !== ''
    && typeof s.vence === 'string' && !Number.isNaN(Date.parse(s.vence)) && ROLES.some((rol) => rol === s.rol)
}

/** No distingue qué dato falló ni si la cuenta existe. Nunca escribe la clave ni el token en la consola. */
export async function iniciarSesion(correo: string, clave: string, cancelar: AbortSignal): Promise<Resultado> {
  let respuesta: Response
  try {
    respuesta = await pedir('institucional', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ correo, clave }),
      signal: AbortSignal.any([cancelar, AbortSignal.timeout(15_000)]),
    })
  } catch {
    return { error: 'conexion' }
  }
  if (respuesta.status === 400 || respuesta.status === 401) return { error: 'credenciales' }
  if ([502, 503, 504].includes(respuesta.status)) return { error: 'conexion' }
  const datos: unknown = respuesta.ok ? await respuesta.json().catch(() => null) : null
  return esSesion(datos) ? { sesion: datos } : { error: 'servidor' }
}

/** Anula el token en el servidor. La sesión de esta página se cierra aunque no haya conexión. */
export async function cerrarSesion(token: string) {
  await pedir('logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, keepalive: true }).catch(() => {})
}
