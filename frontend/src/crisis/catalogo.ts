import type { NuevaCrisis, Recurso } from '../api/cliente'

/**
 * Copia local del catálogo de ayuda (OH-20).
 * Sirve sin red y sin Gemini. Si el servidor responde, se usa su versión.
 * Debe coincidir con backend/src/repositories/catalogo.local.ts.
 */
export const CATALOGO_LOCAL: Recurso[] = [
  { tecnica: 'CIRCULO', video: '/api/v1/videos/circulo.mp4', guia: 'Ofrece mirar el círculo en silencio. Haz una pausa si lo prefiere.' },
  { tecnica: 'HORIZONTE', video: '/api/v1/videos/horizonte.mp4', guia: 'Invita a observar el horizonte. Deja que elija si quiere continuar.' },
]

export const NOMBRES_TECNICA: Record<string, string> = {
  CIRCULO: 'Mirar el círculo',
  HORIZONTE: 'Mirar el horizonte',
}

export const nombreTecnica = (tecnica: string) => NOMBRES_TECNICA[tecnica] ?? tecnica

/** `voz` es la palabra que reconoce el servidor. Debe coincidir con backend/src/repositories/vosk.ts. */
type Opcion<T extends string> = { valor: T; texto: string; voz: string }

/** Las tres preguntas del registro ABC, con las opciones del contrato v1. */
export const TOQUES = [
  {
    campo: 'antecedente',
    pregunta: '¿Qué pasó antes?',
    opciones: [
      { valor: 'RUIDO', texto: 'Mucho ruido', voz: 'ruido' },
      { valor: 'CAMBIO', texto: 'Cambio de actividad', voz: 'cambio' },
      { valor: 'ESPERA', texto: 'Tuvo que esperar', voz: 'espera' },
      { valor: 'OTRO', texto: 'Otra cosa', voz: 'otro' },
    ] satisfies Opcion<NuevaCrisis['antecedente']>[],
  },
  {
    campo: 'conducta',
    pregunta: '¿Qué hizo?',
    opciones: [
      { valor: 'LLANTO', texto: 'Lloró', voz: 'llanto' },
      { valor: 'SE_CUBRE_LOS_OIDOS', texto: 'Se cubrió los oídos', voz: 'se cubre los oídos' },
      { valor: 'SE_ALEJA', texto: 'Se alejó', voz: 'se aleja' },
      { valor: 'OTRA', texto: 'Otra cosa', voz: 'otra' },
    ] satisfies Opcion<NuevaCrisis['conducta']>[],
  },
  {
    campo: 'consecuencia',
    pregunta: '¿Qué pasó después?',
    opciones: [
      { valor: 'PAUSA', texto: 'Hicimos una pausa', voz: 'pausa' },
      { valor: 'MENOS_RUIDO', texto: 'Bajamos el ruido', voz: 'menos ruido' },
      { valor: 'ACOMPANAMIENTO', texto: 'Lo acompañamos', voz: 'acompañamiento' },
      { valor: 'OTRA', texto: 'Otra cosa', voz: 'otra' },
    ] satisfies Opcion<NuevaCrisis['consecuencia']>[],
  },
] as const

export type CampoToque = (typeof TOQUES)[number]['campo']
