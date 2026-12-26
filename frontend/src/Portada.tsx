import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { BarraAjustes } from './componentes/BarraAjustes'
import { Icono } from './componentes/Icono'
import crisis from './imagenes/crisis.webp'
import historial from './imagenes/historial.webp'
import lobo from './imagenes/lobo.webp'
import logo from './imagenes/logo.webp'
import videos from './imagenes/videos.webp'

const ACCESOS = [
  { id: 'crisis', titulo: 'Estoy en una crisis', imagen: crisis },
  { id: 'videos', titulo: 'Videos y juego para mi niño', imagen: videos },
  { id: 'historial', titulo: 'Historial y pasaporte QR', imagen: historial },
]

const PASOS = [
  {
    icono: 'corazon',
    titulo: 'Durante una crisis',
    texto: 'Abre una guía de calma con lo que funciona para ese niño. Cuéntalo con tu voz o con 4 toques si no puedes hablar.',
    enlace: 'Probar modo crisis',
  },
  {
    icono: 'libro',
    titulo: 'En el aula',
    texto: 'Mira el pasaporte de cada niño, marca cómo le fue en cada actividad y avisa al equipo de Inclusión.',
    enlace: 'Ver vista docente',
  },
  {
    icono: 'personas',
    titulo: 'En Inclusión / DECE',
    texto: 'Reúne registros e informes, revisa lo que propone Ohana y firma antes de que llegue a la familia.',
    enlace: 'Ver vista Inclusión',
  },
] as const

const PRIVACIDAD = [
  ['Nunca se graba a un niño', 'Solo se escucha la voz del adulto y el audio se borra apenas se transcribe.'],
  ['Bóveda con doble verificación', 'Los informes clínicos solo los abre el equipo de Inclusión, con un código extra.'],
  ['La familia decide', 'Ve quién revisó los datos de su hijo y puede quitar el acceso cuando quiera.'],
  ['Nada sale sin firma', 'Lo que propone Ohana es un borrador hasta que un profesional lo revisa y lo firma.'],
]

type Seccion = 'cabecera' | 'inicio' | 'accesos' | 'pasos'
type Pendiente = { seccion: Seccion; pantalla: string; boton: HTMLButtonElement }

/** Aviso dentro de la sección del botón pulsado. El role="status" está siempre para que el lector de pantalla lo anuncie. */
function Aviso({ seccion, aviso, onCerrar }: { seccion: Seccion; aviso: Pendiente | null; onCerrar: () => void }) {
  const caja = useRef<HTMLDivElement>(null)
  const visible = aviso?.seccion === seccion ? aviso : null

  useEffect(() => {
    if (visible) caja.current?.scrollIntoView({ block: 'nearest' })
  }, [visible])

  return (
    <div ref={caja} className="aviso" role="status">
      {visible && (
        <p>
          <span>“{visible.pantalla}” todavía no está hecha.</span>
          <button className="enlace" onClick={onCerrar}>Cerrar</button>
        </p>
      )}
    </div>
  )
}

export function Portada() {
  // TODO (OH-15): cambiar estos avisos por la navegación real cuando existan las pantallas.
  const [aviso, setAviso] = useState<Pendiente | null>(null)
  const pendiente = (seccion: Seccion, pantalla: string) => (e: MouseEvent<HTMLButtonElement>) =>
    setAviso({ seccion, pantalla, boton: e.currentTarget })
  const cerrar = () => {
    aviso?.boton.focus()
    setAviso(null)
  }

  return (
    <>
      <a className="saltar" href="#contenido">Saltar al contenido</a>
      <BarraAjustes />

      <header className="cabecera">
        <div className="ancho cabecera-fila">
          <span className="logo"><img src={logo} alt="" />Ohana</span>
          <nav aria-label="Principal">
            <a href="#como-funciona">Cómo funciona</a>
            <a href="#privacidad">Privacidad</a>
            <a href="#accesos">Para familias</a>
            <button className="boton secundario" onClick={pendiente('cabecera', 'Iniciar sesión')}>Iniciar sesión</button>
          </nav>
        </div>
        <div className="ancho"><Aviso seccion="cabecera" aviso={aviso} onCerrar={cerrar} /></div>
      </header>

      <main id="contenido">
        <section className="crema">
          <div className="ancho inicio">
            <div className="inicio-texto">
              <p className="etiqueta">Para formadores de la niñez · Inicial a 7.º EGB</p>
              <h1>Cada estudiante, acompañado <span>a su ritmo.</span></h1>
              <p>Ohana conecta al docente, al equipo de Inclusión y a la familia para acompañar las crisis en el aula y el seguimiento de cada niña y niño, sin grabarlos nunca.</p>
              <div className="botones">
                <button className="boton" onClick={pendiente('inicio', 'Entrar a Ohana')}>Entrar a Ohana</button>
                <a className="boton secundario" href="#como-funciona">Ver cómo funciona</a>
              </div>
              <Aviso seccion="inicio" aviso={aviso} onCerrar={cerrar} />
            </div>
            <img className="lobo" src={lobo} width="920" height="788" alt="Un lobo sonriente leyendo un libro en el campo" />
          </div>
        </section>

        <section id="accesos">
          <div className="ancho">
            <div className="titulo-fila">
              <h2>Accesos rápidos</h2>
              <button className="enlace" onClick={pendiente('accesos', 'Espacio familiar')}>Espacio familiar <Icono nombre="flecha" /></button>
            </div>
            <div className="accesos">
              {ACCESOS.map((a) => (
                <button key={a.id} className={`acceso ${a.id}`} onClick={pendiente('accesos', a.titulo)}>
                  <span className="acceso-texto">{a.titulo}</span>
                  <span className="redondo"><Icono nombre="flecha" /></span>
                  <img src={a.imagen} alt="" />
                </button>
              ))}
            </div>
            <Aviso seccion="accesos" aviso={aviso} onCerrar={cerrar} />
          </div>
        </section>

        <section id="como-funciona" className="crema">
          <div className="ancho">
            <h2 className="grande">Del aula al equipo de Inclusión</h2>
            <div className="pasos">
              {PASOS.map((p) => (
                <article key={p.titulo}>
                  <Icono nombre={p.icono} />
                  <h3>{p.titulo}</h3>
                  <p>{p.texto}</p>
                  <button className="enlace" onClick={pendiente('pasos', p.enlace)}>{p.enlace} <Icono nombre="flecha" /></button>
                </article>
              ))}
            </div>
            <Aviso seccion="pasos" aviso={aviso} onCerrar={cerrar} />
          </div>
        </section>

        <section id="privacidad" className="privacidad fondo-oscuro">
          <div className="ancho privacidad-fila">
            <div className="privacidad-titulo">
              <p>Privacidad y LOPDP</p>
              <h2>Los datos de un niño son de él y de su familia.</h2>
            </div>
            <div className="garantias">
              {PRIVACIDAD.map(([titulo, texto]) => (
                <article key={titulo}><h3>{titulo}</h3><p>{texto}</p></article>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer>
        <div className="ancho">
          <p>Ohana ofrece orientación educativa y apoyo visual. No realiza diagnósticos ni sustituye una evaluación profesional.</p>
          <p>Ohana · Proyecto de la Universidad Central del Ecuador · Prototipo con datos ficticios</p>
        </div>
      </footer>
    </>
  )
}
