import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import type { ClienteOhana } from '../api/cliente'
import { leerCursos, leerEstudiantes, type Estudiante, type FalloDirectorio } from '../api/directorio'
import type { Sesion } from '../api/sesion'
import { Icono } from '../componentes/Icono'
import { MarcoEntrada } from '../componentes/MarcoEntrada'
import { useFocoSeguro } from '../crisis/useFocoSeguro'
import '../estilos/informes.css'
import { ElegirPdf } from './ElegirPdf'
import { ResumenVoz } from './ResumenVoz'
import { RevisionEnvio } from './RevisionEnvio'
import { huella, LIMITES, noAdmitidas, ordenar, SIMULACION, SIN_VER, sumarVista, tamano } from './servicio'
import { Foto, TomarFoto } from './TomarFoto'
import { useEnvio, type Archivo } from './useEnvio'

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
      {estudiante && <Formulario estudiante={estudiante} cliente={cliente} />}
    </MarcoEntrada>
  )
}

type Via = 'pdf' | 'foto' | 'resumen'
type Paso = 'editar' | 'preparando' | 'revisar'
type PropsFormulario = { estudiante: Estudiante; cliente: ClienteOhana }

const VIAS: Record<Via, string> = { pdf: '"Archivo PDF"', foto: '"Foto del informe"', resumen: '"Resumen" (el dictado)' }

/** El borrador vive solo en este estado: al salir o cerrar sesión desaparece con la pantalla. */
function Formulario({ estudiante, cliente }: PropsFormulario) {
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
  const envio = useEnvio(cliente, estudiante.id, (via) => {
    if (via === 'pdf') return setPdf(null)
    setFotos([])
    setResumen('')
  })
  const { destino: revision, zona } = useFocoSeguro<HTMLHeadingElement>()
  const siguiente = useRef(1)
  const vigente = useRef(true)
  const hayContenido = pdf !== null || fotos.length > 0 || resumen.trim() !== ''
  const hayBorrador = hayContenido || pendientes.length > 0
  const terminado = paso === 'revisar' && envio.archivos.length > 0 && envio.archivos.every((a) => a.estado === 'guardado')

  useEffect(() => {
    if (!hayBorrador) return
    // Al recargar o cerrar la pestaña, el navegador pregunta antes de perder el borrador.
    const preguntar = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', preguntar)
    return () => window.removeEventListener('beforeunload', preguntar)
  }, [hayBorrador])
  useEffect(() => {
    vigente.current = true
    return () => { vigente.current = false }
  }, [])
  useEffect(() => { if (terminado) revision.current?.focus() }, [terminado, revision])

  /** Crea los archivos que se van a enviar. Desde aquí sus bytes ya no cambian. */
  async function preparar() {
    if (paso !== 'editar' || !hayContenido || pendientes.length > 0) return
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
    const guardados = terminado ? [] : envio.archivos.filter((a) => a.estado === 'guardado')
    setAviso(guardados.length > 0 ? `Ya está guardado y no hace falta repetirlo: ${guardados.map((a) => a.nombre).join(', ')}.` : '')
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
        <ResumenVoz cliente={cliente} estudianteId={estudiante.id} texto={resumen} onTexto={setResumen} onPendiente={marcar('resumen')} />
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
            <div role="alert">{fallo && <p className="login-error"><Icono nombre="alerta" /><span>{fallo}</span></p>}</div>
            <button type="button" className="boton" aria-disabled={fijo || !hayContenido || pendientes.length > 0} onClick={() => void preparar()}>{fijo ? 'Preparando…' : `Adjuntar al perfil de ${estudiante.alias}`}</button>
          </>
        )}
      </section>
    </div>
  )
}
