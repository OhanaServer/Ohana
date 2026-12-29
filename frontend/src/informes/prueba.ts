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

/** Devuelve siempre el mismo texto. No recibe el audio. */
export async function transcribir(): Promise<{ texto: string } | FalloServicio> {
  await pausa()
  if (!navigator.onLine) return 'sinRed'
  return { texto: 'Texto de ejemplo: el informe ficticio sugiere pausas cortas y avisar antes de cada cambio.' }
}
