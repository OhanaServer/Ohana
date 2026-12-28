import { pedir } from './pedir'

// Contrato: GET /cursos y GET /estudiantes en backend/contracts/openapi.v1.json.
export type Curso = { id: string; nombre: string; age_segment: 'INFANTIL' | 'ADOLESCENTE' }
export type Estudiante = { id: string; alias: string; cursoId: string; cursoNombre: string }
export type FalloDirectorio = 'conexion' | 'sesion' | 'permiso' | 'servidor'

const esTexto = (t: unknown) => typeof t === 'string' && t.trim() !== ''

function esCurso(datos: unknown): datos is Curso {
  const c = datos as Partial<Curso> | null
  return esTexto(c?.id) && esTexto(c?.nombre) && (c?.age_segment === 'INFANTIL' || c?.age_segment === 'ADOLESCENTE')
}

function esEstudiante(datos: unknown): datos is Estudiante {
  const e = datos as Partial<Estudiante> | null
  return [e?.id, e?.alias, e?.cursoId, e?.cursoNombre].every(esTexto)
}

async function leerLista<T>(ruta: string, clave: string, valido: (dato: unknown) => dato is T, token: string, cancelar: AbortSignal): Promise<T[] | FalloDirectorio> {
  let respuesta: Response
  try {
    respuesta = await pedir(ruta, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.any([cancelar, AbortSignal.timeout(15_000)]),
    })
  } catch {
    return 'conexion'
  }
  if (respuesta.status === 401) return 'sesion'
  if (respuesta.status === 403) return 'permiso'
  if ([502, 503, 504].includes(respuesta.status)) return 'conexion'
  const datos = respuesta.ok ? await respuesta.json().catch(() => null) as Record<string, unknown> | null : null
  const lista = datos?.[clave]
  return Array.isArray(lista) && lista.every(valido) ? lista : 'servidor'
}

export const leerCursos = (token: string, cancelar: AbortSignal) => leerLista('cursos', 'cursos', esCurso, token, cancelar)

/** Sin cursoId devuelve los estudiantes de todos los cursos, también los de ADOLESCENTE. */
export const leerEstudiantes = (token: string, cursoId: string, cancelar: AbortSignal) =>
  leerLista(cursoId ? `estudiantes?cursoId=${encodeURIComponent(cursoId)}` : 'estudiantes', 'estudiantes', esEstudiante, token, cancelar)
