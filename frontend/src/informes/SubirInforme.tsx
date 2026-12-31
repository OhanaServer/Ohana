import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import type { ClienteOhana } from '../api/cliente'
import { leerCursos, leerEstudiantes, type Estudiante, type FalloDirectorio } from '../api/directorio'
import type { Sesion } from '../api/sesion'
import { Icono } from '../componentes/Icono'
import { MarcoEntrada } from '../componentes/MarcoEntrada'
import '../estilos/informes.css'
import { ElegirPdf } from './ElegirPdf'
import { ResumenVoz } from './ResumenVoz'
import { servicio, tamano, type FalloServicio } from './servicio'
import { Foto, TomarFoto } from './TomarFoto'

type FalloVisible = Exclude<FalloDirectorio, 'sesion'> | 'ajeno'
type Props = { sesion: Sesion; cliente: ClienteOhana; salir: ReactNode; onSesionTerminada: () => void }

const FALLOS: Record<FalloVisible, string> = {
  conexion: 'No hay conexión con Ohana. Revisa tu internet y vuelve a intentarlo.',
  servidor: 'Ohana no pudo responder. Vuelve a intentarlo en un momento.',
  permiso: 'Tu cuenta no puede ver a este estudiante.',
  ajeno: 'Este estudiante no está en tu directorio. Vuelve y elige otro.',
}

/**
 * Informe externo de un estudiante (OH-41), solo para DECE / Inclusión.
 * Al cambiar de estudiante se abre un formulario nuevo y vacío: nada pasa de un perfil a otro.
 */
export function SubirInforme(props: Props) {
  const { id = '' } = useParams()
  return <Informe key={id} id={id} {...props} />
}

function Informe({ id, sesion, cliente, salir, onSesionTerminada }: Props & { id: string }) {
  const { token } = sesion
  const [estudiante, setEstudiante] = useState<Estudiante | null>(null)
  const [fallo, setFallo] = useState<FalloVisible | null>(null)
  const [intento, setIntento] = useState(0)
  const titulo = useRef<HTMLHeadingElement>(null)
  const terminar = useRef(onSesionTerminada)

  useEffect(() => { terminar.current = onSesionTerminada })
  useEffect(() => {
    const control = new AbortController()
    // El id de la dirección no basta: el estudiante debe estar en el directorio de esta cuenta.
    void Promise.all([leerCursos(token, control.signal), leerEstudiantes(token, '', control.signal)]).then(([cursos, lista]) => {
      if (control.signal.aborted) return
      if (cursos === 'sesion' || lista === 'sesion') return terminar.current()
      if (typeof cursos === 'string') return setFallo(cursos)
      if (typeof lista === 'string') return setFallo(lista)
      const elegido = lista.find((e) => e.id === id)
      if (!elegido || !cursos.some((c) => c.id === elegido.cursoId && c.age_segment === 'INFANTIL')) return setFallo('ajeno')
      setEstudiante(elegido)
    })
    return () => control.abort()
  }, [token, id, intento])

  function reintentar() {
    titulo.current?.focus()
    setFallo(null)
    setIntento(intento + 1)
  }

  return (
    <MarcoEntrada institucion accion={<><Link className="enlace" to="/inclusion"><Icono nombre="volver" />Volver al directorio</Link>{salir}</>}>
      <h1 ref={titulo} tabIndex={-1}>{estudiante ? `Informe externo de ${estudiante.alias}` : 'Informe externo'}</h1>
      {estudiante && <p className="entrada-texto">{estudiante.cursoNombre}</p>}
      <p role="status">{!estudiante && !fallo ? 'Buscando al estudiante…' : ''}</p>
      {fallo && (
        <div role="alert" className="login-error">
          <Icono nombre="alerta" /><span>{FALLOS[fallo]}</span>
          {(fallo === 'conexion' || fallo === 'servidor') && <button className="boton secundario" onClick={reintentar}>Reintentar</button>}
        </div>
      )}
      {estudiante && <Formulario estudiante={estudiante} cliente={cliente} sesion={sesion} onSesionTerminada={onSesionTerminada} />}
    </MarcoEntrada>
  )
}

type Via = 'pdf' | 'foto' | 'resumen'
type Paso = 'editar' | 'confirmar' | 'enviando' | 'simulado'
type PropsFormulario = { estudiante: Estudiante; cliente: ClienteOhana; sesion: Sesion; onSesionTerminada: () => void }

const VIAS: Record<Via, string> = { pdf: '"Archivo PDF"', foto: '"Foto del informe"', resumen: '"Resumen" (el dictado)' }
const FALLOS_ENVIO: Record<Exclude<FalloServicio, 'sesion'>, string> = {
  sinRed: 'No hay conexión. No se envió nada. Tu informe sigue aquí: vuelve a intentarlo cuando tengas internet.',
  incierto: 'No pudimos confirmar si se guardó, así que no lo des por guardado. Tu informe sigue aquí.',
  permiso: 'Tu cuenta no puede agregar informes a este estudiante. No se guardó nada.',
  servidor: 'Ohana no pudo guardar el informe. Sigue aquí: vuelve a intentarlo en un momento.',
}

/** El borrador vive solo en este estado: al salir o cerrar sesión desaparece con la pantalla. */
function Formulario({ estudiante, cliente, sesion, onSesionTerminada }: PropsFormulario) {
  const [pdf, setPdf] = useState<File | null>(null)
  const [fotos, setFotos] = useState<{ id: number; imagen: Blob }[]>([])
  const [resumen, setResumen] = useState('')
  const [pendientes, setPendientes] = useState<Via[]>([])
  const [aviso, setAviso] = useState('')
  const [paso, setPaso] = useState<Paso>('editar')
  const [falloEnvio, setFalloEnvio] = useState<Exclude<FalloServicio, 'sesion'> | null>(null)
  const revision = useRef<HTMLHeadingElement>(null)
  const pregunta = useRef<HTMLHeadingElement>(null)
  const envio = useRef<AbortController | null>(null)
  const siguiente = useRef(1)
  const hayContenido = pdf !== null || fotos.length > 0 || resumen.trim() !== ''
  const hayBorrador = hayContenido || pendientes.length > 0

  useEffect(() => {
    if (!hayBorrador) return
    // Al recargar o cerrar la pestaña, el navegador pregunta antes de perder el borrador.
    const preguntar = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', preguntar)
    return () => window.removeEventListener('beforeunload', preguntar)
  }, [hayBorrador])

  // Al salir o cambiar de estudiante, el envío se cancela y su respuesta ya no cuenta.
  useEffect(() => () => envio.current?.abort(), [])
  // El foco pasa a la pregunta y, al terminar o volver a editar, a la revisión.
  const pasoAnterior = useRef(paso)
  useEffect(() => {
    if (pasoAnterior.current === paso) return
    pasoAnterior.current = paso
    if (paso === 'confirmar') pregunta.current?.focus()
    if (paso === 'editar' || paso === 'simulado') revision.current?.focus()
  }, [paso])

  function preguntar() {
    if (!servicio || !hayContenido || pendientes.length > 0) return
    setFalloEnvio(null)
    setAviso('')
    setPaso('confirmar')
  }

  function sesionVigente() {
    if (Date.parse(sesion.vence) > Date.now()) return true
    onSesionTerminada()
    return false
  }

  async function adjuntar() {
    if (!servicio || paso !== 'confirmar' || !sesionVigente()) return
    const control = new AbortController()
    envio.current = control
    setPaso('enviando')
    const informe = { pdf, fotos: fotos.map((f) => f.imagen), resumen: resumen.trim() }
    const resultado = await servicio.guardar(estudiante.id, informe, control.signal)
    if (control.signal.aborted) return
    if (resultado === 'sesion') return onSesionTerminada()
    if (resultado !== 'ok') {
      setFalloEnvio(resultado)
      setPaso('editar')
      return
    }
    vaciar()
    setPaso('simulado')
  }

  function vaciar() {
    setPdf(null)
    setFotos([])
    setResumen('')
    setAviso('')
  }

  /** Anota si una vía tiene algo que la persona todavía no usó ni descartó. */
  const marcar = (via: Via) => (pendiente: boolean) =>
    setPendientes((antes) => pendiente ? [...antes.filter((v) => v !== via), via] : antes.filter((v) => v !== via))

  function quitarPdf() {
    setPdf(null)
    setAviso('Quitaste el PDF.')
    revision.current?.focus()
  }

  function quitarFoto(id: number) {
    setFotos((antes) => antes.filter((f) => f.id !== id))
    setAviso('Quitaste la foto.')
    revision.current?.focus()
  }

  // TODO (OH-43): cuando exista el guardado real, aquí irá su propio mensaje.
  if (paso === 'simulado') {
    return (
      <section className="permiso informe-fin" aria-labelledby="revision">
        <h2 id="revision" ref={revision} tabIndex={-1}>Simulación terminada</h2>
        <p><strong>No se guardó nada de verdad.</strong> El informe de prueba de {estudiante.alias} ya se borró de esta página.</p>
        <button type="button" className="boton secundario" onClick={() => setPaso('editar')}>Empezar otro informe</button>
      </section>
    )
  }

  // Mientras se confirma o se envía, el borrador no cambia: se adjunta justo lo que se ve.
  const fijo = paso !== 'editar'
  return (
    <div className="informe">
      <p className="informe-aviso"><Icono nombre="atencion" /><span>{servicio
        ? 'Modo de prueba: guardar y dictar son simulaciones. Nada se guarda ni se envía de verdad.'
        : 'Guardar todavía no está disponible. Nada de lo que hagas aquí se guardará.'}</span></p>
      <div className="permiso informe-uso">
        <h2>Para qué se usa</h2>
        <p>El equipo de DECE / Inclusión usa el informe para preparar los apoyos de este estudiante en la escuela. Ohana no hace diagnósticos.</p>
        <p>Lo que elijas queda solo en la memoria de esta página. Se borra al descartarlo, al adjuntarlo, al salir y al cerrar sesión.</p>
        <p><strong>Usa solo datos ficticios.</strong></p>
      </div>
      <div className="informe-vias" inert={fijo}>
        <ElegirPdf hayPdf={pdf !== null} onPendiente={marcar('pdf')} onUsar={(nuevo) => { setPdf(nuevo); setAviso('El PDF está en la revisión.') }} />
        <TomarFoto cuantas={fotos.length} onPendiente={marcar('foto')} onUsar={(imagen) => {
          const id = siguiente.current++
          setFotos((antes) => [...antes, { id, imagen }])
          setAviso('La foto está en la revisión.')
        }} />
        <ResumenVoz cliente={cliente} estudianteId={estudiante.id} texto={resumen} onTexto={setResumen} onPendiente={marcar('resumen')} />
      </div>
      <section className="permiso informe-revision" aria-labelledby="revision">
        <h2 id="revision" ref={revision} tabIndex={-1}>Revisión</h2>
        <p role="status">{aviso}</p>
        {!hayContenido && <p>Todavía no hay nada para el perfil de {estudiante.alias}.</p>}
        {pdf && (
          <div className="ficha" inert={fijo}>
            <h3>PDF</h3>
            <p>{pdf.name}, {tamano(pdf.size)}</p>
            <button type="button" className="boton secundario" onClick={quitarPdf}>Quitar el PDF</button>
          </div>
        )}
        {fotos.length > 0 && (
          <div className="ficha" inert={fijo}>
            <h3>Fotos</h3>
            <ul className="informe-fotos">
              {fotos.map((f, i) => (
                <li key={f.id}>
                  <Foto imagen={f.imagen} descripcion={`Foto ${i + 1} del informe`} />
                  <button type="button" className="boton secundario" onClick={() => quitarFoto(f.id)}>Quitar la foto {i + 1}</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {resumen.trim() && (
          <div className="ficha">
            <h3>Resumen</h3>
            <p className="informe-resumen">{resumen.trim()}</p>
          </div>
        )}
        {pendientes.length > 0 && <p>Antes de adjuntar, usa o descarta lo que dejaste abierto en {pendientes.map((v) => VIAS[v]).join(' y ')}.</p>}
        <div role="alert">{falloEnvio && <p className="login-error"><Icono nombre="alerta" /><span>{FALLOS_ENVIO[falloEnvio]}</span></p>}</div>
        {!fijo ? (
          <>
            <button type="button" className="boton" aria-disabled={!servicio || !hayContenido || pendientes.length > 0} aria-describedby={servicio ? undefined : 'sin-guardar'} onClick={preguntar}>Adjuntar al perfil de {estudiante.alias}</button>
            {!servicio && <p id="sin-guardar">Guardar todavía no está disponible.</p>}
          </>
        ) : (
          <div className="confirmar" role="group" aria-labelledby="confirmar-informe">
            <h3 id="confirmar-informe" ref={pregunta} tabIndex={-1}>¿Adjuntar al perfil de {estudiante.alias}, {estudiante.cursoNombre}?</h3>
            <p>Solo se adjunta lo que ves en esta revisión.</p>
            <div className="decisiones">
              <button type="button" className="boton secundario" aria-disabled={paso === 'enviando'} onClick={() => void adjuntar()}>{paso === 'enviando' ? 'Enviando…' : 'Sí, adjuntar'}</button>
              <button type="button" className="boton secundario" aria-disabled={paso === 'enviando'} onClick={() => { if (paso === 'confirmar') setPaso('editar') }}>Seguir editando</button>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
