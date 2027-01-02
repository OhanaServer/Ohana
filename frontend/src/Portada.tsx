import { Link } from 'react-router'
import { Icono } from './componentes/Icono'
import crisis from './imagenes/crisis.webp'
import historial from './imagenes/historial.webp'
import lobo from './imagenes/lobo.webp'
import logo from './imagenes/logo.webp'
import videos from './imagenes/videos.webp'
import type { Viaje } from './viaje'

const ACCESOS = [
  { id: 'crisis', ruta: '/crisis', titulo: 'Estoy en una crisis', imagen: crisis, proximamente: false },
  { id: 'videos', ruta: '/recursos', titulo: 'Videos y juego para mi niño', imagen: videos, proximamente: true },
  { id: 'historial', ruta: '/historial', titulo: 'Historial y pasaporte QR', imagen: historial, proximamente: true },
]

const PASOS = [
  {
    icono: 'corazon',
    titulo: 'Durante una crisis',
    texto: 'El docente marcará 3 toques visuales: qué pasó antes, qué hizo el estudiante y qué pasó después. Los recursos de calma estarán siempre a la mano.',
    enlace: 'Probar modo crisis',
    ruta: '/crisis',
  },
  {
    icono: 'libro',
    titulo: 'En el aula',
    texto: 'El docente verá solo la información pedagógica autorizada de sus estudiantes asignados y registrará lo que observa.',
    enlace: 'Ver vista docente',
    ruta: '/docente',
  },
  {
    icono: 'personas',
    titulo: 'En el DECE / Departamento de Inclusión',
    texto: 'Reunirá en un solo lugar las observaciones del aula y los informes externos, para reducir el trabajo administrativo. Ayudará a preparar pautas, reportes y borradores de apoyo para el DIAC. Una persona siempre los revisará y validará antes de usarlos o compartirlos.',
    enlace: 'Ver vista Inclusión',
    ruta: '/inclusion',
  },
] as const

const DISPONIBLE = [
  'Portada para celular, tableta y computadora',
  'Modo Calma',
  'Tamaño de texto del 90 % al 200 %',
  'Inicio de sesión por rol',
  'Guía de ayuda en crisis',
]

const PREVISTO = [
  'Registro de 3 toques',
  'Panel del DECE / Departamento de Inclusión',
  'Apoyo para pautas, reportes y DIAC',
  'Videos y juegos',
  'Historial y pasaporte QR',
]

const PRIVACIDAD = [
  ['Sin video de menores', 'Esta versión no graba video de niñas ni niños.'],
  ['Permisos por rol', 'Cada persona entra con el rol que le da su institución. La información clínica se separa de la pedagógica.'],
  ['Consentimiento informado', 'La familia o representante recibe un aviso claro antes de decidir sobre los datos.'],
  ['Revisión humana obligatoria', 'Las propuestas son borradores orientativos. Una persona debe revisarlas y validarlas antes de usarlas o compartirlas.'],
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
              <p className="etiqueta">Para Unidades Educativas del Ecuador · Inicial a 7.º EGB</p>
              <h1 tabIndex={-1}>Cada estudiante, acompañado <span>a su ritmo.</span></h1>
              <p>Ohana conecta al DECE o Departamento de Inclusión, al docente de aula, a la familia y a especialistas externos para acompañar a estudiantes con TEA o necesidades educativas específicas (NEE).</p>
              <div className="botones">
                <Link className="boton" {...acceso('entrar', '/entrada')}>Iniciar sesión</Link>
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
                  <span className="acceso-texto">{a.titulo}{a.proximamente && <> <span className="proximamente">Próximamente</span></>}</span>
                  <span className="redondo"><Icono nombre="flecha" /></span>
                  <img src={a.imagen} alt="" />
                </Link>
              ))}
            </div>
          </div>
        </section>

        <section id="como-funciona" className="crema">
          <div className="ancho">
            <h2 className="grande">Del aula al DECE / Departamento de Inclusión</h2>
            <p className="bajo-titulo">Así funcionará Ohana. Más abajo puedes ver qué está disponible hoy.</p>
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

        <section id="disponible">
          <div className="ancho">
            <h2 className="grande">Qué puedes usar hoy</h2>
            <div className="pasos">
              <article>
                <h3>Disponible en esta versión</h3>
                <ul>{DISPONIBLE.map((t) => <li key={t}>{t}</li>)}</ul>
              </article>
              <article>
                <h3>Previsto para próximas fases</h3>
                <ul>{PREVISTO.map((t) => <li key={t}>{t}</li>)}</ul>
              </article>
              <article>
                <h3>Modalidades previstas</h3>
                <p><strong>Piloto Free:</strong> para que una institución pruebe Ohana con un grupo inicial de estudiantes.</p>
                <p><strong>Institucional:</strong> para usar Ohana en toda la unidad educativa.</p>
              </article>
            </div>
          </div>
        </section>

        <section id="privacidad" className="privacidad fondo-oscuro">
          <div className="ancho privacidad-fila">
            <div className="privacidad-titulo">
              <p>Privacidad y LOPDP</p>
              <h2>Los datos de cada estudiante se tratan con permiso y cuidado.</h2>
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
