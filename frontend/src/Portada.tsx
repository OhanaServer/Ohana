import { Link } from 'react-router'
import { Icono } from './componentes/Icono'
import crisis from './imagenes/crisis.webp'
import historial from './imagenes/historial.webp'
import lobo from './imagenes/lobo.webp'
import logo from './imagenes/logo.webp'
import videos from './imagenes/videos.webp'
import type { Viaje } from './viaje'

const ACCESOS = [
  { id: 'crisis', ruta: '/crisis', titulo: 'Estoy en una crisis', imagen: crisis },
  { id: 'videos', ruta: '/recursos', titulo: 'Videos y juego para mi niño', imagen: videos },
  { id: 'historial', ruta: '/historial', titulo: 'Historial y pasaporte QR', imagen: historial },
]

const PASOS = [
  {
    icono: 'corazon',
    titulo: 'Durante una crisis',
    texto: 'Abre una guía de calma con lo que funciona para ese niño. Cuéntalo con tu voz o con 4 toques si no puedes hablar.',
    enlace: 'Probar modo crisis',
    ruta: '/crisis',
  },
  {
    icono: 'libro',
    titulo: 'En el aula',
    texto: 'Mira el pasaporte de cada niño, marca cómo le fue en cada actividad y avisa al equipo de Inclusión.',
    enlace: 'Ver vista docente',
    ruta: '/docente',
  },
  {
    icono: 'personas',
    titulo: 'En Inclusión / DECE',
    texto: 'Reúne registros e informes, revisa lo que propone Ohana y firma antes de que llegue a la familia.',
    enlace: 'Ver vista Inclusión',
    ruta: '/inclusion',
  },
] as const

const PRIVACIDAD = [
  ['Nunca se graba a un niño', 'Solo se escucha la voz del adulto y el audio se borra apenas se transcribe.'],
  ['Bóveda con doble verificación', 'Los informes clínicos solo los abre el equipo de Inclusión, con un código extra.'],
  ['La familia decide', 'Ve quién revisó los datos de su hijo y puede quitar el acceso cuando quiera.'],
  ['Nada sale sin firma', 'Lo que propone Ohana es un borrador hasta que un profesional lo revisa y lo firma.'],
]

/** onElegir recuerda el acceso pulsado, para devolverle el foco al volver. */
export function Portada({ onElegir }: { onElegir: (id: string) => void }) {
  const acceso = (id: string, ruta: string) => ({
    id: `acceso-${id}`,
    to: ruta,
    state: { portada: true } satisfies Viaje,
    onClick: () => onElegir(`acceso-${id}`),
  })

  return (
    <>
      <header className="cabecera">
        <div className="ancho cabecera-fila">
          <span className="logo"><img src={logo} alt="" />Ohana</span>
          <nav aria-label="Principal">
            <a href="#como-funciona">Cómo funciona</a>
            <a href="#privacidad">Privacidad</a>
            <a href="#accesos">Para familias</a>
            <Link className="boton secundario" {...acceso('sesion', '/entrada')}>Iniciar sesión</Link>
          </nav>
        </div>
      </header>

      <main id="contenido">
        <section className="crema">
          <div className="ancho inicio">
            <div className="inicio-texto">
              <p className="etiqueta">Para formadores de la niñez · Inicial a 7.º EGB</p>
              <h1 tabIndex={-1}>Cada estudiante, acompañado <span>a su ritmo.</span></h1>
              <p>Ohana conecta al docente, al equipo de Inclusión y a la familia para acompañar las crisis en el aula y el seguimiento de cada niña y niño, sin grabarlos nunca.</p>
              <div className="botones">
                <Link className="boton" {...acceso('entrar', '/entrada')}>Entrar a Ohana</Link>
                <a className="boton secundario" href="#como-funciona">Ver cómo funciona</a>
              </div>
            </div>
            <img className="lobo" src={lobo} width="920" height="788" alt="Un lobo sonriente leyendo un libro en el campo" />
          </div>
        </section>

        <section id="accesos">
          <div className="ancho">
            <div className="titulo-fila">
              <h2>Accesos rápidos</h2>
              <Link className="enlace" {...acceso('familia', '/familia')}>Espacio familiar <Icono nombre="flecha" /></Link>
            </div>
            <div className="accesos">
              {ACCESOS.map((a) => (
                <Link key={a.id} className={`acceso ${a.id}`} {...acceso(a.id, a.ruta)}>
                  <span className="acceso-texto">{a.titulo}</span>
                  <span className="redondo"><Icono nombre="flecha" /></span>
                  <img src={a.imagen} alt="" />
                </Link>
              ))}
            </div>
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
                  <Link className="enlace" {...acceso(p.icono, p.ruta)}>{p.enlace} <Icono nombre="flecha" /></Link>
                </article>
              ))}
            </div>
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
    </>
  )
}
