import type { ReactNode } from 'react'
import logo from '../imagenes/logo.webp'
import { Icono } from './Icono'

/** Fondo y cabecera que comparten la entrada, el inicio de sesión y las páginas de cada rol. */
export function MarcoEntrada({ accion, children }: { accion: ReactNode; children: ReactNode }) {
  return (
    <div className="entrada">
      <div className="circulos" aria-hidden="true"><span /><span /><span /><span /></div>
      <header className="ancho entrada-cabecera">
        <span className="logo"><img src={logo} alt="" /><span>Ohana<small>nadie se queda atrás</small></span></span>
        {accion}
        <p className="institucion"><Icono nombre="escuela" />Unidad Educativa de ejemplo</p>
      </header>
      <main id="contenido" className="ancho entrada-contenido">{children}</main>
    </div>
  )
}
