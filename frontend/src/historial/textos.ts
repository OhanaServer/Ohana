import type { Historial } from '../api/cliente'
import { TOQUES, type CampoToque } from '../crisis/catalogo'

export type Episodio = Historial['episodios'][number]

/** Siempre en hora de Ecuador, aunque el equipo tenga otra zona horaria. */
const zona = { timeZone: 'America/Guayaquil' } as const
const DIA = new Intl.DateTimeFormat('es-EC', { ...zona, dateStyle: 'long' })
const DIA_Y_HORA = new Intl.DateTimeFormat('es-EC', { ...zona, dateStyle: 'long', timeStyle: 'short' })

export const dia = (fecha: string) => DIA.format(new Date(fecha))
export const diaYHora = (fecha: string) => DIA_Y_HORA.format(new Date(fecha))

export const INCIERTA = 'No se pudo confirmar si el DIAC se aprobó. Puede haber quedado guardado.'

export const ORDEN = 'Del más reciente al más antiguo. Fechas y horas de Ecuador.'

/** La misma pregunta y la misma respuesta que vio el docente al registrar. */
export function respuestaDe(campo: CampoToque, episodio: Episodio): string {
  const opciones: readonly { valor: string; texto: string }[] = TOQUES.find((t) => t.campo === campo)!.opciones
  return opciones.find((o) => o.valor === episodio[campo])?.texto ?? episodio[campo]
}

export const VALORACIONES: Record<NonNullable<Episodio['efectividad']>, string> = { SI: 'Sí ayudó', PARCIAL: 'Ayudó en parte', NO: 'No ayudó' }
export const SIN_VALORACION = 'Sin valoración'
