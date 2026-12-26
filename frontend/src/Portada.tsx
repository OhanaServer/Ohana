import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { BarraAjustes } from './componentes/BarraAjustes'
import { Icono } from './componentes/Icono'
import crisis from './imagenes/crisis.webp'
import historial from './imagenes/historial.webp'
import lobo from './imagenes/lobo.webp'
import logo from './imagenes/logo.webp'
import videos from './imagenes/videos.webp'

const ACCESOS = [
  { id: 'crisis', titulo: 'Estoy en una crisis', imagen: crisis, proximamente: false },
  { id: 'videos', titulo: 'Videos y juego para mi niño', imagen: videos, proximamente: true },
  { id: 'historial', titulo: 'Historial y pasaporte QR', imagen: historial, proximamente: true },
]

const PASOS = [
  {
    icono: 'corazon',
    titulo: 'Durante una crisis',
    texto: 'El docente marcará 3 toques visuales: qué pasó antes, qué hizo el estudiante y qué pasó después. Los recursos de calma estarán siempre a la mano.',
    enlace: 'Probar modo crisis',
  },
  {
    icono: 'libro',
    titulo: 'En el aula',
    texto: 'El docente verá solo la información pedagógica autorizada de sus estudiantes asignados y registrará lo que observa.',
    enlace: 'Ver vista docente',
  },
  {
    icono: 'personas',
    titulo: 'En el DECE / Departamento de Inclusión',
    texto: 'Reunirá en un solo lugar las observaciones del aula y los informes externos, para reducir el trabajo administrativo. Ayudará a preparar pautas, reportes y borradores de apoyo para el DIAC. Una persona siempre los revisará y validará antes de usarlos o compartirlos.',
    enlace: 'Ver vista Inclusión',
  },
] as const

const DISPONIBLE = [
  'Portada para celular, tableta y computadora',
  'Modo Calma',
  'Tamaño de texto del 90 % al 200 %',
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
              <p className="etiqueta">Para Unidades Educativas del Ecuador · Inicial a 7.º EGB</p>
              <h1>Cada estudiante, acompañado <span>a su ritmo.</span></h1>
              <p>Ohana conecta al DECE o Departamento de Inclusión, al docente de aula, a la familia y a especialistas externos para acompañar a estudiantes con TEA o necesidades educativas específicas (NEE).</p>
              <div className="botones">
                <button className="boton" onClick={pendiente('inicio', 'Iniciar sesión')}>Iniciar sesión</button>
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
                  <span className="acceso-texto">{a.titulo}{a.proximamente && <> <span className="proximamente">Próximamente</span></>}</span>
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
            <h2 className="grande">Del aula al DECE / Departamento de Inclusión</h2>
            <p className="bajo-titulo">Así funcionará Ohana. Más abajo puedes ver qué está disponible hoy.</p>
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

      <footer>
        <div className="ancho">
          <p>Ohana ofrece orientación educativa y apoyo visual. No realiza diagnósticos ni sustituye una evaluación profesional.</p>
          <p>Ohana · Proyecto de la Universidad Central del Ecuador · Prototipo con datos ficticios</p>
        </div>
      </footer>
    </>
  )
}
