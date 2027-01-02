import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Icono } from './componentes/Icono'
import { MarcoEntrada } from './componentes/MarcoEntrada'

const VOLVER = <Link className="enlace" to="/"><Icono nombre="volver" />Volver al inicio</Link>

/** Los videos están en la ayuda en crisis (OH-20). El juego todavía no existe. */
export function Recursos() {
  return (
    <MarcoEntrada accion={VOLVER}>
      <h1 tabIndex={-1}>Videos y juego para mi niño</h1>
      <p className="entrada-texto">Los videos para acompañar a tu niño están en la ayuda en crisis. El juego todavía no está disponible.</p>
      <p className="espacio-accion"><Link className="boton" to="/crisis">Ver los videos</Link></p>
    </MarcoEntrada>
  )
}

export function Historial({ espacio, salir }: { espacio: string; salir: ReactNode }) {
  return (
    <MarcoEntrada institucion accion={<>{VOLVER}{salir}</>}>
      <h1 tabIndex={-1}>Historial y pasaporte QR</h1>
      <p className="entrada-texto">Esta página todavía no está disponible; por ahora, continúa en tu espacio.</p>
      <p className="espacio-accion"><Link className="boton" to={espacio}>Ir a mi espacio</Link></p>
    </MarcoEntrada>
  )
}
