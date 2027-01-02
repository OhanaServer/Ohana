import type { ReactNode } from 'react'
import { Link } from 'react-router'
import logo from '../imagenes/logo.webp'
import { Icono } from './Icono'

type Props = { accion: ReactNode; institucion?: boolean; crisis?: boolean; children: ReactNode }

/**
 * Fondo y cabecera que comparten todas las pantallas, menos la portada.
 * `crisis` agrega el acceso a la ayuda. No se usa donde puede haber un borrador largo sin guardar.
 */
export function MarcoEntrada({ accion, institucion = false, crisis = false, children }: Props) {
  return (
    <div className="entrada">
      <div className="circulos" aria-hidden="true"><span /><span /><span /><span /></div>
      <header className="ancho entrada-cabecera">
        <span className="logo"><img src={logo} alt="" /><span>Ohana<small>nadie se queda atrás</small></span></span>
        {accion}
        {crisis && <Link className="boton-crisis" to="/crisis"><Icono nombre="corazon" />Ayuda en crisis</Link>}
        {institucion && <p className="institucion"><Icono nombre="escuela" />Unidad Educativa de ejemplo</p>}
      </header>
      <main id="contenido" className="ancho entrada-contenido">{children}</main>
    </div>
  )
}
