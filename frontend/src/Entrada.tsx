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
    texto: 'Veo a mis estudiantes, su pasaporte y tengo ayuda inmediata si alguien se desregula.',
  },
  {
    id: 'inclusion',
    rol: 'DECE_INCLUSION',
    icono: 'personas',
    titulo: 'Equipo de Inclusión',
    texto: 'Reviso registros, actualizo pasaportes y acompaño a docentes y familias. (O el DECE si no hay departamento.)',
  },
  {
    id: 'familia',
    rol: 'REPRESENTANTE',
    icono: 'corazon',
    titulo: 'Soy familia',
    texto: 'Veo cómo le fue a mi hijo, recibo la guía para casa y decido quién ve sus datos.',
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

      <p className="lopdp"><Icono nombre="candado" /><span>Cada quien ve solo lo que le corresponde. Datos protegidos según la LOPDP.</span></p>
    </MarcoEntrada>
  )
}
