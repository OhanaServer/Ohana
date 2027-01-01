import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import type { ClienteOhana } from '../api/cliente'
import { leerCursos, leerEstudiantes, type Estudiante, type FalloDirectorio } from '../api/directorio'
import type { Sesion } from '../api/sesion'
import { Icono } from '../componentes/Icono'
import { MarcoEntrada } from '../componentes/MarcoEntrada'
import { useFocoSeguro } from '../crisis/useFocoSeguro'
import '../estilos/informes.css'
import { ElegirPdf } from './ElegirPdf'
import { comprobarPermiso, FALLOS_PERMISO, type FalloPermiso } from './permiso'
import { ResumenVoz } from './ResumenVoz'
import { RevisionEnvio } from './RevisionEnvio'
import { huella, LIMITES, noAdmitidas, ordenar, SIMULACION, SIN_VER, sumarVista, tamano } from './servicio'
import { Foto, TomarFoto } from './TomarFoto'
import { useEnvio, type Archivo, type Via as ViaArchivo } from './useEnvio'

type FalloVisible = Exclude<FalloDirectorio, 'sesion'> | 'ajeno' | 'historial'
/** Qué se perdería al salir. vacio: nada. */
type Borrador = 'vacio' | 'abierto' | 'enviando' | 'incierto'
/** Lo que pasó con los archivos hasta que se perdió el permiso. */
type Cierre = { guardados: ViaArchivo[]; inciertos: ViaArchivo[] }
type Props = { sesion: Sesion; cliente: ClienteOhana; salir: ReactNode; onSesionTerminada: () => void }

const FALLOS: Record<FalloVisible, string> = {
  conexion: 'No hay conexión con Ohana. Revisa tu internet y vuelve a intentarlo.',
  servidor: 'Ohana no pudo responder. Vuelve a intentarlo en un momento.',
  permiso: 'Tu cuenta no puede ver a este estudiante.',
  ajeno: 'Este estudiante no está en tu directorio. Vuelve y elige otro.',
  historial: 'Tu cuenta no tiene permiso para el historial de este estudiante, así que no puedes agregar un informe. La familia puede no haberlo dado o haberlo retirado.',
}
const AL_SALIR: Record<Exclude<Borrador, 'vacio'>, string> = {
  abierto: '',
  enviando: 'Hay un envío en curso. Aunque salgas, el archivo podría guardarse igual.',
  incierto: 'Un archivo quedó sin confirmar y podría estar guardado.',
}
// Sin el nombre del archivo: puede tener datos del estudiante.
const ARCHIVOS: Record<ViaArchivo, string> = { pdf: 'el PDF que elegiste', propio: 'el PDF con las fotos y el resumen' }
const nombrar = (vias: ViaArchivo[]) => (['pdf', 'propio'] as const).filter((v) => vias.includes(v)).map((v) => ARCHIVOS[v]).join(' y ')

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
  const [cierre, setCierre] = useState<Cierre | null>(null)
  const [borrador, setBorrador] = useState<Borrador>('vacio')
  const [saliendo, setSaliendo] = useState(false)
  const [intento, setIntento] = useState(0)
  const navegar = useNavigate()
  const volver = useRef<HTMLAnchorElement>(null)
  const pregunta = useRef<HTMLHeadingElement>(null)
  const titulo = useRef<HTMLHeadingElement>(null)
  const terminar = useRef(onSesionTerminada)

  useEffect(() => { terminar.current = onSesionTerminada })
  useEffect(() => {
    const control = new AbortController()
    // El id de la dirección no basta: el estudiante debe estar en el directorio de esta cuenta.
    void Promise.all([leerCursos(token, control.signal), leerEstudiantes(token, '', control.signal)]).then(async ([cursos, lista]) => {
      if (control.signal.aborted) return
      if (cursos === 'sesion' || lista === 'sesion') return terminar.current()
      if (typeof cursos === 'string') return setFallo(cursos)
      if (typeof lista === 'string') return setFallo(lista)
      const elegido = lista.find((e) => e.id === id)
      if (!elegido || !cursos.some((c) => c.id === elegido.cursoId && c.age_segment === 'INFANTIL')) return setFallo('ajeno')
      const permiso = await comprobarPermiso(cliente, id, control.signal)
      // Con 401, el cliente ya cerró la sesión.
      if (control.signal.aborted || permiso === 'sesion') return
      if (permiso !== 'permitido') return setFallo(permiso === 'retirado' ? 'historial' : permiso)
      setEstudiante(elegido)
    })
    return () => control.abort()
  }, [token, id, cliente, intento])

  useEffect(() => { if (saliendo) pregunta.current?.focus() }, [saliendo])
  const anotarBorrador = useCallback((nuevo: Borrador) => {
    setBorrador(nuevo)
    if (nuevo === 'vacio') setSaliendo(false)
  }, [])

  function preguntarAlSalir(e: MouseEvent) {
    // Abrir el enlace en otra pestaña no borra nada.
    if (borrador === 'vacio' || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    setSaliendo(true)
    pregunta.current?.focus()
  }

  function quedarse() {
    setSaliendo(false)
    volver.current?.focus()
  }

  function reintentar() {
    titulo.current?.focus()
    setFallo(null)
    setIntento(intento + 1)
  }

  /** Se perdió el permiso: al quitar el formulario se borra el borrador y se apagan la cámara y el micrófono. */
  function cerrar(datos: Cierre) {
    setCierre(datos)
    setEstudiante(null)
    titulo.current?.focus()
  }

  return (
    <MarcoEntrada institucion accion={<><Link ref={volver} className="enlace" to="/inclusion" onClick={preguntarAlSalir}><Icono nombre="volver" />Volver al directorio</Link>{salir}</>}>
      <h1 ref={titulo} tabIndex={-1}>{estudiante ? `Informe externo de ${estudiante.alias}` : 'Informe externo'}</h1>
      {estudiante && <p className="entrada-texto">{estudiante.cursoNombre}</p>}
      {saliendo && borrador !== 'vacio' && (
        <section className="permiso informe-salir" aria-labelledby="salir">
          <h2 id="salir" ref={pregunta} tabIndex={-1}>¿Salir y borrar este informe?</h2>
          <p>{AL_SALIR[borrador]} Lo que tienes en esta página se borrará.</p>
          <div className="decisiones">
            <button type="button" className="boton secundario" onClick={quedarse}>Seguir aquí</button>
            <button type="button" className="boton secundario" onClick={() => void navegar('/inclusion')}>Salir y borrar</button>
          </div>
        </section>
      )}
      <p role="status">{!estudiante && !fallo && !cierre ? 'Buscando al estudiante…' : ''}</p>
      {fallo && (
        <div role="alert" className="login-error informe-error">
          <Icono nombre="alerta" /><span>{FALLOS[fallo]}</span>
          {(fallo === 'conexion' || fallo === 'servidor') && <button className="boton secundario" onClick={reintentar}>Reintentar</button>}
        </div>
      )}
      {cierre && (
        <div role="alert" className="login-error informe-error">
          <Icono nombre="alerta" />
          <span>
            Tu cuenta ya no tiene permiso para el historial de este estudiante. La familia puede haberlo retirado. Cerramos el informe y borramos de esta página lo que quedaba.
            {cierre.guardados.length > 0 && ` Antes de eso se guardó en el servidor: ${nombrar(cierre.guardados)}.`}
            {cierre.inciertos.length > 0 && ` Quedó sin confirmar y podría estar guardado: ${nombrar(cierre.inciertos)}.`}
            {SIMULACION && ' Modo de prueba: nada se guardó de verdad.'}
          </span>
        </div>
      )}
      {estudiante && <Formulario estudiante={estudiante} cliente={cliente} onSinPermiso={cerrar} onBorrador={anotarBorrador} />}
    </MarcoEntrada>
  )
}

type Via = 'pdf' | 'foto' | 'resumen'
type Paso = 'editar' | 'preparando' | 'revisar'
type PropsFormulario = { estudiante: Estudiante; cliente: ClienteOhana; onSinPermiso: (cierre: Cierre) => void; onBorrador: (borrador: Borrador) => void }

const VIAS: Record<Via, string> = { pdf: '"Archivo PDF"', foto: '"Foto del informe"', resumen: '"Resumen" (el dictado)' }

/** El borrador vive solo en este estado: al salir o cerrar sesión desaparece con la pantalla. */
function Formulario({ estudiante, cliente, onSinPermiso, onBorrador }: PropsFormulario) {
  const [pdf, setPdf] = useState<File | null>(null)
  const [fotos, setFotos] = useState<{ id: number; imagen: Blob }[]>([])
  const [resumen, setResumen] = useState('')
  const [pendientes, setPendientes] = useState<Via[]>([])
  const [aviso, setAviso] = useState('')
  const [paso, setPaso] = useState<Paso>('editar')
  const [fallo, setFallo] = useState('')
  const [reducidas, setReducidas] = useState(false)
  // Páginas vistas de cada archivo. Las del PDF elegido cuentan desde que se elige.
  const [vistas, setVistas] = useState({ pdf: SIN_VER, propio: SIN_VER })
  // Lo que el servidor confirma sale del borrador: al seguir editando queda solo lo que falta.
  const guardados = useRef<ViaArchivo[]>([])
  const envio = useEnvio(cliente, estudiante.id, (via) => {
    guardados.current.push(via)
    if (via === 'pdf') return setPdf(null)
    setFotos([])
    setResumen('')
  }, (inciertos) => onSinPermiso({ guardados: guardados.current, inciertos }))
  // Tras un 403 al dictar: puede faltar solo el permiso de voz o también el del historial.
  const [sinVoz, setSinVoz] = useState(false)
  const [permiso, setPermiso] = useState<'' | 'comprobando' | FalloPermiso>('')
  const consulta = useRef<AbortController | null>(null)
  const { destino: revision, zona } = useFocoSeguro<HTMLHeadingElement>()
  const siguiente = useRef(1)
  const vigente = useRef(true)
  const hayContenido = pdf !== null || fotos.length > 0 || resumen.trim() !== ''
  const hayBorrador = hayContenido || pendientes.length > 0
  const terminado = paso === 'revisar' && envio.archivos.length > 0 && envio.archivos.every((a) => a.estado === 'guardado')

  const borrador: Borrador = !hayBorrador ? 'vacio' : envio.ocupado === 'enviando' ? 'enviando'
    : envio.archivos.some((a) => a.estado === 'incierto' || a.estado === 'ausente') ? 'incierto' : 'abierto'

  useEffect(() => onBorrador(borrador), [borrador, onBorrador])
  useEffect(() => () => onBorrador('vacio'), [onBorrador])
  useEffect(() => {
    if (!hayBorrador) return
    // Al recargar o cerrar la pestaña, el navegador pregunta antes de perder el borrador.
    const preguntar = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', preguntar)
    return () => window.removeEventListener('beforeunload', preguntar)
  }, [hayBorrador])
  useEffect(() => {
    vigente.current = true
    return () => {
      vigente.current = false
      consulta.current?.abort()
    }
  }, [])
  useEffect(() => { if (terminado) revision.current?.focus() }, [terminado, revision])

  /** Mientras no se sepa si sigue el permiso, no se puede enviar. */
  async function revisarPermiso() {
    setSinVoz(true)
    setPermiso('comprobando')
    const control = new AbortController()
    consulta.current = control
    const resultado = await comprobarPermiso(cliente, estudiante.id, control.signal)
    if (control.signal.aborted || resultado === 'sesion') return
    if (resultado === 'retirado') return onSinPermiso({ guardados: guardados.current, inciertos: [] })
    setPermiso(resultado === 'permitido' ? '' : resultado)
  }

  /** Crea los archivos que se van a enviar. Desde aquí sus bytes ya no cambian. */
  async function preparar() {
    if (paso !== 'editar' || !hayContenido || pendientes.length > 0 || permiso !== '') return
    setAviso('')
    const texto = ordenar(resumen)
    const raras = noAdmitidas(texto)
    if (raras.length > 0) return setFallo(`El PDF no puede escribir esto del resumen: ${raras.join(' ')}. Quítalo o cámbialo por palabras.`)
    setFallo('')
    setPaso('preparando')
    try {
      const nuevos: Archivo[] = []
      const agregar = async (via: Archivo['via'], nombre: string, bytes: Uint8Array<ArrayBuffer>) => {
        nuevos.push({ via, nombre, bytes, sha256: await huella(bytes), estado: 'pendiente', motivo: '' })
      }
      if (pdf) await agregar('pdf', `PDF elegido: ${pdf.name}`, new Uint8Array(await pdf.arrayBuffer()))
      let menores = false
      if (fotos.length > 0 || texto) {
        // El creador de PDF pesa: se descarga solo cuando hace falta.
        const { crearPdf } = await import('./crearPdf')
        const creado = await crearPdf({ alias: estudiante.alias, fecha: new Date(), resumen: texto, fotos: fotos.map((f) => f.imagen) })
        if (!vigente.current) return
        if (!creado) {
          setPaso('editar')
          return setFallo(`Las fotos y el resumen no caben en un archivo de ${tamano(LIMITES.archivoBytes)}. ${fotos.length > 0 ? 'Quita alguna foto o acorta el resumen.' : 'Acorta el resumen.'}`)
        }
        menores = creado.reducidas
        const partes = [fotos.length === 1 ? '1 foto' : fotos.length > 1 && `${fotos.length} fotos`, texto && 'el resumen'].filter(Boolean)
        await agregar('propio', `PDF con ${partes.join(' y ')}`, creado.bytes)
      }
      if (!vigente.current) return
      setReducidas(menores)
      setVistas((antes) => ({ ...antes, propio: SIN_VER }))
      envio.preparar(nuevos)
      setPaso('revisar')
    } catch {
      if (!vigente.current) return
      setPaso('editar')
      setFallo('No pudimos preparar los archivos. Revisa tu internet y vuelve a intentarlo. Tu informe sigue aquí.')
    }
  }

  function editar() {
    const listos = terminado ? [] : envio.archivos.filter((a) => a.estado === 'guardado')
    if (terminado) guardados.current = []
    setAviso(listos.length > 0 ? `Ya está guardado y no hace falta repetirlo: ${listos.map((a) => a.nombre).join(', ')}.` : '')
    envio.preparar([])
    setPaso('editar')
    revision.current?.focus()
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

  if (terminado) {
    return (
      <section className="permiso informe-fin" aria-labelledby="revision">
        <h2 id="revision" ref={revision} tabIndex={-1}>{SIMULACION ? 'Simulación terminada' : 'Informe guardado'}</h2>
        {SIMULACION
          ? <p><strong>No se guardó nada de verdad.</strong> El informe de prueba de {estudiante.alias} ya se borró de esta página.</p>
          : <p>El servidor confirmó que guardó {envio.archivos.length === 1 ? 'el archivo' : `los ${envio.archivos.length} archivos`} de {estudiante.alias}. Ya se borró de esta página.</p>}
        {envio.archivos.filter((a) => a.motivo).map((a) => <p key={a.via}>{a.nombre}. {a.motivo}</p>)}
        <button type="button" className="boton secundario" onClick={editar}>Empezar otro informe</button>
      </section>
    )
  }

  // Desde que se prepara, el borrador no cambia: se adjunta justo lo que se ve.
  const fijo = paso !== 'editar'
  return (
    <div className="informe">
      {SIMULACION && <p className="informe-aviso"><Icono nombre="atencion" /><span>Modo de prueba: guardar y dictar son simulaciones. Nada se guarda ni se envía de verdad.</span></p>}
      <div className="permiso informe-uso">
        <h2>Para qué se usa</h2>
        <p>El equipo de DECE / Inclusión usa el informe para preparar los apoyos de este estudiante en la escuela. Ohana no hace diagnósticos.</p>
        <p>Lo que elijas queda solo en la memoria de esta página. Se borra al descartarlo, al guardarlo, al salir y al cerrar sesión.</p>
        <p><strong>Usa solo datos ficticios.</strong></p>
      </div>
      <div className="informe-vias" inert={fijo}>
        <ElegirPdf hayPdf={pdf !== null} onPendiente={marcar('pdf')} onUsar={(nuevo, vistasAlElegir) => { setPdf(nuevo); setVistas((antes) => ({ ...antes, pdf: vistasAlElegir })); setAviso('El PDF está en la revisión.') }} />
        <TomarFoto cuantas={fotos.length} onPendiente={marcar('foto')} onUsar={(imagen) => {
          const id = siguiente.current++
          setFotos((antes) => [...antes, { id, imagen }])
          setAviso('La foto está en la revisión.')
        }} />
        <ResumenVoz cliente={cliente} estudianteId={estudiante.id} texto={resumen} onTexto={setResumen} onPendiente={marcar('resumen')} bloqueada={sinVoz} onSinPermiso={() => void revisarPermiso()} />
      </div>
      <section className="permiso informe-revision" aria-labelledby="revision" {...zona}>
        <h2 id="revision" ref={revision} tabIndex={-1}>Revisión</h2>
        <p role="status">{aviso}</p>
        {paso === 'revisar' ? <RevisionEnvio estudiante={estudiante} envio={envio} reducidas={reducidas} vistas={vistas}
          onVista={(via, pagina, total) => setVistas((antes) => ({ ...antes, [via]: sumarVista(antes[via], pagina, total) }))} onEditar={editar} /> : (
          <>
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
            {(fotos.length > 0 || resumen.trim()) && <p>Las fotos y el resumen se unen en un PDF. Lo verás antes de adjuntarlo.</p>}
            {pendientes.length > 0 && <p>Antes de adjuntar, usa o descarta lo que dejaste abierto en {pendientes.map((v) => VIAS[v]).join(' y ')}.</p>}
            <p role="status">{permiso === 'comprobando' ? 'Comprobando el permiso. Espera un momento para adjuntar.' : ''}</p>
            <div role="alert">
              {(permiso === 'conexion' || permiso === 'servidor') && (
                <div className="login-error">
                  <Icono nombre="alerta" /><span>{FALLOS_PERMISO[permiso]} No se puede adjuntar todavía. Tu informe sigue aquí.</span>
                  <button type="button" className="boton secundario" onClick={() => void revisarPermiso()}>Reintentar</button>
                </div>
              )}
            </div>
            <div role="alert">{fallo && <p className="login-error"><Icono nombre="alerta" /><span>{fallo}</span></p>}</div>
            <button type="button" className="boton" aria-disabled={fijo || !hayContenido || pendientes.length > 0 || permiso !== ''} onClick={() => void preparar()}>{fijo ? 'Preparando…' : `Adjuntar al perfil de ${estudiante.alias}`}</button>
          </>
        )}
      </section>
    </div>
  )
}
