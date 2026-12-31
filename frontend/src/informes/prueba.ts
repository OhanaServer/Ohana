// Simulación para npm run dev:prueba. No guarda ni transcribe nada y no entra en la compilación.
import type { FalloServicio, Informe } from './servicio'

// Resúmenes que provocan cada error. Están en el README.
const ERRORES: Record<string, FalloServicio> = {
  'error sesion': 'sesion',
  'error permiso': 'permiso',
  'error servidor': 'servidor',
  'error respuesta': 'incierto',
}

const pausa = () => new Promise((listo) => setTimeout(listo, 600))

export async function guardar(_perfilId: string, informe: Informe): Promise<'ok' | FalloServicio> {
  await pausa()
  if (!navigator.onLine) return 'sinRed'
  return ERRORES[informe.resumen.toLowerCase()] ?? 'ok'
}

/** Dictados que fallan según el alias. Están en el README. */
const DICTADOS_DE_ERROR: Record<string, number> = { Río: 403, Nube: 503 }

/** POST /ninos/{id}/voz?modo=libre. Devuelve siempre el mismo texto y no usa el audio. */
export function responderVoz({ id, alias }: { id: string; alias: string }): Response {
  const fallo = DICTADOS_DE_ERROR[alias]
  if (fallo) return Response.json({ code: 'SIMULADO' }, { status: fallo })
  return Response.json({ student_id: id, texto: 'Texto de ejemplo: el informe ficticio sugiere pausas cortas.', editable: true, registrado: false })
}
