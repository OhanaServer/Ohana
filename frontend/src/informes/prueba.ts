// Simulación de OH-41 para npm run dev:prueba. Datos ficticios: no guarda archivos ni transcribe, y no entra en la compilación.
import { huella } from './servicio'

const error = (status: number) => Response.json({ code: 'SIMULADO' }, { status })
type Alumno = { id: string; alias: string }

// Casos que fallan según el alias. Están en el README.
const DICTADOS_DE_ERROR: Record<string, number> = { Río: 403, Nube: 503 }
const RECHAZOS: Record<string, number> = { Río: 403, Luna: 400, Mar: 413 }

/** Solo el tamaño y la huella de lo que se envió, nunca su contenido. Dura hasta recargar la página. */
const DOCUMENTOS: { id: string; studentId: string; contentType: string; sizeBytes: number; sha256: string; createdAt: string }[] = []
/** Cuántas veces se llamó a cada ruta con cada estudiante. */
const VECES = new Map<string, number>()
function contar(clave: string) {
  const n = (VECES.get(clave) ?? 0) + 1
  VECES.set(clave, n)
  return n
}

/** POST /ninos/{id}/voz?modo=libre. Devuelve siempre el mismo texto y no usa el audio. */
export function responderVoz({ id, alias }: Alumno): Response {
  if (DICTADOS_DE_ERROR[alias]) return error(DICTADOS_DE_ERROR[alias])
  return Response.json({ student_id: id, texto: 'Texto de ejemplo: el informe ficticio sugiere pausas cortas.', editable: true, registrado: false })
}

/** GET /ninos/{id}/expedientes. Duna no tiene permiso y Faro lo pierde cuando se guarda su primer archivo. */
export function listarExpedientes({ id, alias }: Alumno): Response {
  if (alias === 'Duna' || (alias === 'Faro' && DOCUMENTOS.some((d) => d.studentId === id))) return error(403)
  return Response.json({ expedientes: [] })
}

/** GET /documentos?studentId= */
export function listarDocumentos({ id, alias }: Alumno): Response {
  if (alias === 'Cometa' && contar('lista Cometa') === 2) return error(500)
  return Response.json({ documentos: DOCUMENTOS.filter((d) => d.studentId === id) })
}

/** POST /documentos */
export async function guardarDocumento({ id, alias }: Alumno, contenidoBase64: string): Promise<Response> {
  if (RECHAZOS[alias]) return error(RECHAZOS[alias])
  const vez = contar(alias)
  if ((alias === 'Nube' && vez === 1) || (alias === 'Estrella' && vez === 2)) return error(503)
  if (alias === 'Bosque' && vez === 1) throw new TypeError('Se perdió el envío')
  const bytes = Uint8Array.from(atob(contenidoBase64), (c) => c.charCodeAt(0))
  const documento = { id: crypto.randomUUID(), studentId: id, contentType: 'application/pdf', sizeBytes: bytes.length, sha256: await huella(bytes), createdAt: new Date().toISOString() }
  DOCUMENTOS.unshift(documento)
  if ((alias === 'Colibrí' || alias === 'Cometa') && vez === 1) throw new TypeError('Se guardó, pero se perdió la respuesta')
  return Response.json({ documento }, { status: 201 })
}
