import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import type { Rol } from './api/sesion'
import { Icono } from './componentes/Icono'
import { MarcoEntrada } from './componentes/MarcoEntrada'
import { MedidorRuido } from './componentes/MedidorRuido'
import { Mensaje } from './componentes/Mensaje'
import type { Viaje } from './viaje'

const ESPACIOS: Record<Rol, { titulo: string; texto: string; cuenta: string }> = {
  DOCENTE: { titulo: 'Espacio docente', texto: 'Aquí verás a tus estudiantes y su pasaporte.', cuenta: 'de docente' },
  DECE_INCLUSION: { titulo: 'Espacio de Inclusión', texto: 'Aquí revisarás los registros y los pasaportes.', cuenta: 'del equipo de Inclusión' },
  REPRESENTANTE: { titulo: 'Espacio familiar', texto: 'Aquí verás cómo le fue a tu hijo y la guía para casa.', cuenta: 'de familia' },
}

/** Página provisional de cada rol. */
export function Espacio({ rol, salir }: { rol: Rol; salir: ReactNode }) {
  const { titulo, texto, cuenta } = ESPACIOS[rol]
  const { elegido } = (useLocation().state ?? {}) as Viaje
  const otro = elegido !== undefined && elegido !== rol
  return (
    <MarcoEntrada institucion crisis accion={<><Link className="enlace" to="/"><Icono nombre="volver" />Volver al inicio</Link>{salir}</>}>
      <h1 tabIndex={-1}>{titulo}</h1>
      <Mensaje texto={otro ? `Tu cuenta es ${cuenta}, por eso abrimos el ${titulo}.` : null} />
      <p className="entrada-texto">{texto} Esta página es provisional.</p>
      {rol === 'DOCENTE' && <p className="espacio-accion"><Link className="boton" to="/docente/estudiantes">Mis estudiantes</Link></p>}
      {rol === 'DOCENTE' && <MedidorRuido />}
      {rol === 'REPRESENTANTE' && <p className="espacio-accion"><Link className="boton" to="/consentimiento">Ver los permisos</Link></p>}
    </MarcoEntrada>
  )
}
