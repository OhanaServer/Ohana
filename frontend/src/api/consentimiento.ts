import { pedir } from './pedir'

// Contrato: GET /api/v1/avisos y GET /api/v1/ninos (backend/contracts/openapi.v1.json).
const FINALIDADES = ['REGISTRO_ABC', 'INTERVENCION', 'HISTORIAL'] as const

export type Finalidad = (typeof FINALIDADES)[number]
export type Aviso = { version: string; alcance: string; acceso: string; retiro: string; finalidades: Record<Finalidad, string> }
export type Nino = { id: string; alias: string; edad: number }
export type Fallo = 'conexion' | 'sesion' | 'servidor'

const esTexto = (t: unknown) => typeof t === 'string' && t.trim() !== ''

function esAviso(datos: unknown): datos is Aviso {
  const a = datos as Partial<Aviso> | null
  return [a?.version, a?.alcance, a?.acceso, a?.retiro].every(esTexto) && FINALIDADES.every((f) => esTexto(a?.finalidades?.[f]))
}

function esLista(datos: unknown): datos is { perfiles: Nino[] } {
  const perfiles = (datos as { perfiles?: unknown } | null)?.perfiles
  return Array.isArray(perfiles) && perfiles.every((n: Partial<Nino> | null) => esTexto(n?.id) && esTexto(n?.alias) && Number.isInteger(n?.edad))
}

async function leer<T>(ruta: string, valido: (datos: unknown) => datos is T, cancelar: AbortSignal, token?: string): Promise<T | Fallo> {
  let respuesta: Response
  try {
    respuesta = await pedir(ruta, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: AbortSignal.any([cancelar, AbortSignal.timeout(15_000)]),
    })
  } catch {
    return 'conexion'
  }
  if (respuesta.status === 401) return 'sesion'
  if ([502, 503, 504].includes(respuesta.status)) return 'conexion'
  const datos: unknown = respuesta.ok ? await respuesta.json().catch(() => null) : null
  return valido(datos) ? datos : 'servidor'
}

/** Es público: no envía el token. */
export const leerAviso = (cancelar: AbortSignal) => leer('avisos', esAviso, cancelar)

export async function leerNinos(token: string, cancelar: AbortSignal): Promise<Nino[] | Fallo> {
  const datos = await leer('ninos', esLista, cancelar, token)
  return typeof datos === 'string' ? datos : datos.perfiles
}
