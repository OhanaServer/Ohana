import { Link } from 'react-router'
import { Icono } from './componentes/Icono'
import { MarcoEntrada } from './componentes/MarcoEntrada'
import type { Viaje } from './viaje'

const ROLES = [
  {
    id: 'docente',
    rol: 'DOCENTE',
    icono: 'casa',
    titulo: 'Soy docente',
    texto: 'Veré la información autorizada de mis estudiantes asignados.',
  },
  {
    id: 'inclusion',
    rol: 'DECE_INCLUSION',
    icono: 'personas',
    titulo: 'DECE / Departamento de Inclusión',
    texto: 'Reuniré las observaciones del aula y revisaré los apoyos antes de compartirlos.',
  },
  {
    id: 'familia',
    rol: 'REPRESENTANTE',
    icono: 'corazon',
    titulo: 'Soy familia',
    texto: 'Recibiré la guía para casa y decidiré sobre los permisos de los datos.',
  },
] as const

export function Entrada() {
  return (
    <MarcoEntrada institucion accion={<Link className="enlace" to="/"><Icono nombre="volver" />Volver al inicio</Link>}>
      <p className="etiqueta"><Icono nombre="corazon" />Una app para los formadores de la niñez</p>
      <h1 tabIndex={-1}>¿Cómo entras hoy?</h1>
      <p className="entrada-texto">Docentes, equipos de inclusión y familias, acompañando juntos a cada niña y niño según lo que necesita.</p>

      <div className="roles">
        <ul>
          {ROLES.map((r) => (
            <li key={r.id} className={`rol ${r.id}`}>
              <span className="rol-icono"><Icono nombre={r.icono} /></span>
              <h2>{r.titulo}</h2>
              <p>{r.texto}</p>
              {/* El rol lo decide la cuenta, no la tarjeta elegida. */}
              <Link className="enlace" aria-label={`Entrar: ${r.titulo}`} to="/login" state={{ elegido: r.rol } satisfies Viaje}>Entrar <Icono nombre="flecha" /></Link>
            </li>
          ))}
        </ul>
      </div>

      <p className="lopdp"><Icono nombre="candado" /><span>Cada persona entra con el rol que le da su institución. Prototipo con datos ficticios.</span></p>
    </MarcoEntrada>
  )
}
