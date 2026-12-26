import { Icono } from './Icono'

const PALABRAS = { estable: 'Estable', atencion: 'Atención', alerta: 'Alerta' }

export type TipoEstado = keyof typeof PALABRAS

/** El estado se entiende por la palabra y el ícono, no solo por el color. */
export function Estado({ tipo }: { tipo: TipoEstado }) {
  return <span className={`estado ${tipo}`}><Icono nombre={tipo} />{PALABRAS[tipo]}</span>
}
