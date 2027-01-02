import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Icono } from './componentes/Icono'
import { MarcoEntrada } from './componentes/MarcoEntrada'

const VOLVER = <Link className="enlace" to="/"><Icono nombre="volver" />Volver al inicio</Link>

/** Los videos y el juego son parte de OH-20. */
export function Recursos() {
  return (
    <MarcoEntrada accion={VOLVER}>
      <h1 tabIndex={-1}>Videos y juego para mi niño</h1>
      <p className="entrada-texto">Los videos llegarán pronto.</p>
    </MarcoEntrada>
  )
}

export function Historial({ salir }: { salir: ReactNode }) {
  return (
    <MarcoEntrada institucion accion={<>{VOLVER}{salir}</>}>
      <h1 tabIndex={-1}>Historial y pasaporte QR</h1>
      <p className="entrada-texto">Todavía no hay datos para mostrar. Esta página es provisional.</p>
    </MarcoEntrada>
  )
}
