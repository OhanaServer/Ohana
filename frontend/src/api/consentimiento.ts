import { pedir } from './pedir'

// Contrato: /avisos, /ninos y /consentimientos en backend/contracts/openapi.v1.json.
const FINALIDADES = ['REGISTRO_ABC', 'INTERVENCION', 'HISTORIAL'] as const

export type Finalidad = (typeof FINALIDADES)[number]
export type Decision = 'ACEPTAR' | 'RETIRAR'
export type Aviso = { version: string; alcance: string; acceso: string; retiro: string; finalidades: Record<Finalidad, string> }
export type Nino = { id: string; alias: string; edad: number }
export type Constancia = { perfilId: string; destinatarioId: string; finalidad: Finalidad; decision: string; version: string; momento: string }
export type Fallo = 'conexion' | 'sesion' | 'servidor'
/** 'incierto': la petición salió, pero no se sabe si el servidor la guardó. */
export type FalloEnvio = 'sinRed' | 'incierto' | 'datos' | 'sesion' | 'permiso' | 'conflicto'

const esTexto = (t: unknown) => typeof t === 'string' && t.trim() !== ''

function esAviso(datos: unknown): datos is Aviso {
  const a = datos as Partial<Aviso> | null
  return [a?.version, a?.alcance, a?.acceso, a?.retiro].every(esTexto) && FINALIDADES.every((f) => esTexto(a?.finalidades?.[f]))
}

function esNino(datos: unknown): datos is Nino {
  const n = datos as Partial<Nino> | null
  return esTexto(n?.id) && esTexto(n?.alias) && Number.isInteger(n?.edad)
}

function esLista(datos: unknown): datos is { perfiles: Nino[] } {
  const perfiles = (datos as { perfiles?: unknown } | null)?.perfiles
  return Array.isArray(perfiles) && perfiles.every(esNino)
}

function esConstancia(datos: unknown): datos is Constancia {
  const c = datos as Partial<Constancia> | null
  return [c?.perfilId, c?.destinatarioId, c?.finalidad, c?.decision, c?.version].every(esTexto) && !Number.isNaN(Date.parse(String(c?.momento)))
}

function esHistoria(datos: unknown): datos is { decisiones: Constancia[] } {
  const decisiones = (datos as { decisiones?: unknown } | null)?.decisiones
  return Array.isArray(decisiones) && decisiones.every(esConstancia)
}

async function leer<T>(ruta: string, valido: (datos: unknown) => datos is T, cancelar?: AbortSignal, token?: string): Promise<T | Fallo> {
  const limite = AbortSignal.timeout(15_000)
  let respuesta: Response
  try {
    respuesta = await pedir(ruta, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: cancelar ? AbortSignal.any([cancelar, limite]) : limite,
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

async function enviar(ruta: string, token: string, cuerpo: object): Promise<{ datos: unknown } | FalloEnvio> {
  if (!navigator.onLine) return 'sinRed'
  let respuesta: Response
  try {
    respuesta = await pedir(ruta, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    return 'incierto'
  }
  const fallos: Record<number, FalloEnvio> = { 400: 'datos', 401: 'sesion', 403: 'permiso', 409: 'conflicto' }
  if (fallos[respuesta.status]) return fallos[respuesta.status]
  return respuesta.status === 201 ? { datos: await respuesta.json().catch(() => null) } : 'incierto'
}

/** Crea al niño con el permiso base aceptado. La respuesta no trae la fecha: se lee de GET /consentimientos. */
export async function crearNino(token: string, alias: string, edad: number, version: string): Promise<{ nino: Nino; constancia: Constancia | null } | FalloEnvio> {
  const respuesta = await enviar('ninos', token, { alias, edad, consentimiento: { version, decision: 'ACEPTAR' } })
  if (typeof respuesta === 'string') return respuesta
  const nino = (respuesta.datos as { perfil?: unknown } | null)?.perfil
  if (!esNino(nino)) return 'incierto'
  const historia = await leer(`consentimientos?perfilId=${encodeURIComponent(nino.id)}`, esHistoria, undefined, token)
  const constancia = typeof historia === 'string' ? undefined : historia.decisiones.find((d) =>
    d.perfilId === nino.id && d.finalidad === 'REGISTRO_ABC' && d.decision === 'ACEPTAR' && d.version === version)
  return { nino, constancia: constancia ?? null }
}

/** Acepta o retira el permiso base. Solo da por buena una constancia que coincide con lo pedido. */
export async function decidirBase(token: string, perfilId: string, titularId: string, decision: Decision, version: string): Promise<Constancia | FalloEnvio> {
  const pedido = { perfilId, finalidad: 'REGISTRO_ABC', destinatarioId: titularId, decision, version } as const
  const respuesta = await enviar('consentimientos', token, pedido)
  if (typeof respuesta === 'string') return respuesta
  const c = (respuesta.datos as { constancia?: unknown } | null)?.constancia
  return esConstancia(c) && Object.entries(pedido).every(([clave, valor]) => c[clave as keyof typeof pedido] === valor) ? c : 'incierto'
}
