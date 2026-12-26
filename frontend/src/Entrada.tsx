import { Link } from 'react-router'
import { Aviso } from './componentes/Aviso'
import { Icono } from './componentes/Icono'
import { useAviso } from './componentes/useAviso'
import logo from './imagenes/logo.webp'

const ROLES = [
  {
    id: 'docente',
    icono: 'casa',
    titulo: 'Soy docente',
    texto: 'Veo a mis estudiantes, su pasaporte y tengo ayuda inmediata si alguien se desregula.',
  },
  {
    id: 'inclusion',
    icono: 'personas',
    titulo: 'Equipo de Inclusión',
    texto: 'Reviso registros, actualizo pasaportes y acompaño a docentes y familias. (O el DECE si no hay departamento.)',
  },
  {
    id: 'familia',
    icono: 'corazon',
    titulo: 'Soy familia',
    texto: 'Veo cómo le fue a mi hijo, recibo la guía para casa y decido quién ve sus datos.',
  },
] as const

export function Entrada() {
  // TODO (OH-15): abrir el inicio de sesión de cada rol cuando exista.
  const { aviso, abrir, cerrar } = useAviso()

  return (
    <div className="entrada">
      <div className="circulos" aria-hidden="true"><span /><span /><span /><span /></div>

      <header className="ancho entrada-cabecera">
        <span className="logo"><img src={logo} alt="" /><span>Ohana<small>nadie se queda atrás</small></span></span>
        <Link className="enlace" to="/"><Icono nombre="volver" />Volver al inicio</Link>
        <p className="institucion"><Icono nombre="escuela" />Unidad Educativa de ejemplo</p>
      </header>

      <main id="contenido" className="ancho entrada-contenido">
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
                <button className="enlace" aria-label={`Entrar: ${r.titulo}`} onClick={abrir('roles', r.titulo)}>Entrar <Icono nombre="flecha" /></button>
              </li>
            ))}
          </ul>
          <Aviso seccion="roles" aviso={aviso} onCerrar={cerrar} />
        </div>

        <p className="lopdp"><Icono nombre="candado" /><span>Cada quien ve solo lo que le corresponde. Datos protegidos según la LOPDP.</span></p>
      </main>
    </div>
  )
}
