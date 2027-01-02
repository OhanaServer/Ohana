import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { crearCliente, ErrorApi, MENSAJES, type ClienteOhana, type EstudiantesAsignados, type PautasDeAula } from '../api/cliente'
import type { Sesion } from '../api/sesion'
import { Icono } from '../componentes/Icono'
import { MarcoEntrada } from '../componentes/MarcoEntrada'
import { useFocoSeguro } from '../crisis/useFocoSeguro'
import { Acompanamiento } from './Acompanamiento'

type Estudiante = EstudiantesAsignados['estudiantes'][number]
type Props = { sesion: Sesion; salir: ReactNode; onSesionTerminada: () => void }

const volverEspacio = <Link className="enlace" to="/docente"><Icono nombre="volver" />Volver a mi espacio</Link>

/** Errores en los que vale la pena volver a intentar. */
const reintentable = (e: unknown) => e instanceof ErrorApi && (e.tipo === 'sin-conexion' || e.tipo === 'servidor')

/** Aquí nada se reintenta solo, así que el mensaje compartido de "sin conexión" no sirve. */
function textoDe(e: unknown) {
  if (!(e instanceof ErrorApi)) return MENSAJES.servidor
  return e.tipo === 'sin-conexion' ? 'No hay conexión con Ohana. Revisa tu internet y pulsa Reintentar.' : e.message
}

/** El botón sigue en la página mientras carga. Si al terminar desaparece con el foco, el foco pasa al título. */
function useReintento(cargando: boolean, titulo: RefObject<HTMLHeadingElement | null>) {
  const boton = useRef<HTMLButtonElement>(null)
  const reintentando = useRef(false)

  useEffect(() => {
    if (cargando || !reintentando.current) return
    reintentando.current = false
    if (!boton.current && document.activeElement === document.body) titulo.current?.focus()
  }, [cargando, titulo])

  return { boton, marcarReintento: () => { reintentando.current = true } }
}

type PropsAviso = { error: { texto: string; reintentar: boolean }; cargando: boolean; boton: RefObject<HTMLButtonElement | null>; onReintentar: () => void }

/** El texto se vacía mientras carga: si el error se repite, el lector de pantalla vuelve a anunciarlo. */
function AvisoError({ error, cargando, boton, onReintentar }: PropsAviso) {
  return (
    <div className="login-error aviso-docente">
      <Icono nombre="alerta" />
      <span role="alert">{cargando ? '' : error.texto}</span>
      {error.reintentar && <button ref={boton} type="button" className="boton secundario" aria-disabled={cargando} onClick={onReintentar}>{cargando ? 'Cargando…' : 'Reintentar'}</button>}
    </div>
  )
}

/**
 * Mis estudiantes (OH-17). Solo los de los cursos asignados al docente;
 * el servidor filtra por teacher_assignments e institución.
 */
export function MisEstudiantes({ sesion, salir, onSesionTerminada }: Props) {
  const cliente = useMemo(() => crearCliente({ obtenerToken: () => sesion.token }), [sesion])
  const [lista, setLista] = useState<Estudiante[] | null>(null)
  const [error, setError] = useState<{ texto: string; reintentar: boolean } | null>(null)
  const [cargando, setCargando] = useState(true)
  const [intento, setIntento] = useState(0)
  const titulo = useRef<HTMLHeadingElement>(null)
  const { boton, marcarReintento } = useReintento(cargando, titulo)
  const terminar = useRef(onSesionTerminada)

  useEffect(() => { terminar.current = onSesionTerminada })
  useEffect(() => {
    const control = new AbortController()
    cliente.misEstudiantes(control.signal)
      .then((r) => {
        if (control.signal.aborted) return
        setLista(r.estudiantes)
        setError(null)
        setCargando(false)
      })
      .catch((e) => {
        if (control.signal.aborted) return
        // Sesión vencida o rechazada: se cierra de verdad, no solo se avisa.
        if (e instanceof ErrorApi && e.tipo === 'sin-sesion') return terminar.current()
        setError({ texto: textoDe(e), reintentar: reintentable(e) })
        setCargando(false)
      })
    return () => control.abort()
  }, [cliente, intento])

  function reintentar() {
    if (cargando) return
    marcarReintento()
    setCargando(true)
    setIntento((n) => n + 1)
  }

  // Agrupados por curso, en el orden en que llegan.
  const cursos = useMemo(() => {
    const grupos = new Map<string, { nombre: string; estudiantes: Estudiante[] }>()
    for (const e of lista ?? []) {
      const g = grupos.get(e.cursoId) ?? { nombre: e.cursoNombre, estudiantes: [] }
      g.estudiantes.push(e)
      grupos.set(e.cursoId, g)
    }
    return [...grupos.entries()]
  }, [lista])

  return (
    <MarcoEntrada institucion crisis accion={<>{volverEspacio}{salir}</>}>
      <h1 ref={titulo} tabIndex={-1}>Mis estudiantes</h1>
      <p className="entrada-texto">Solo ves a los estudiantes de tus cursos. Elige uno para ver sus pautas de aula.</p>
      <div role="status">
        {cargando && <p>Cargando…</p>}
        {lista && lista.length === 0 && <p>Todavía no tienes estudiantes asignados. Pídelo al equipo de Inclusión.</p>}
      </div>
      {error && <AvisoError error={error} cargando={cargando} boton={boton} onReintentar={reintentar} />}
      {cursos.map(([cursoId, curso]) => (
        <section key={cursoId} className="curso" aria-labelledby={`curso-${cursoId}`}>
          <h2 id={`curso-${cursoId}`}>{curso.nombre}</h2>
          <ul className="estudiantes">
            {curso.estudiantes.map((e) => (
              <li key={e.id}>
                <Link className="estudiante" to={`/docente/estudiantes/${e.id}`}>
                  <span>{e.alias}</span>
                  <span className="estudiante-ver">Ver pautas<Icono nombre="flecha" /></span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </MarcoEntrada>
  )
}

type PropsFicha = Props & { cliente: ClienteOhana }

type EstadoFicha =
  | { tipo: 'cargando' }
  | { tipo: 'ficha'; alias: string; curso: string; pautas: PautasDeAula['pautas'] }
  | { tipo: 'error'; texto: string; reintentar: boolean; cargando?: boolean }

/**
 * Ficha de pautas de aula (OH-17). Muestra solo pautas autorizadas:
 * nunca historia clínica, informes de diagnóstico ni clips.
 *
 * Cada navegación (también con atrás y adelante del navegador) monta una ficha nueva y vacía,
 * así nunca queda a la vista la ficha de otro estudiante ni una ficha anterior.
 */
export function FichaPautas(props: PropsFicha) {
  const { key } = useLocation()
  return <Ficha key={key} {...props} />
}

function Ficha({ sesion, cliente, salir, onSesionTerminada }: PropsFicha) {
  const { id = '' } = useParams()
  // Si se pierde el acceso, el campo con el foco desaparece: el foco pasa al título.
  const { destino, zona } = useFocoSeguro<HTMLHeadingElement>()
  // Un solo estado: un error reemplaza a la ficha, nunca se muestran juntos.
  const [estado, setEstado] = useState<EstadoFicha>({ tipo: 'cargando' })
  const [intento, setIntento] = useState(0)
  // Al reintentar sigue el mismo aviso, con su botón. Un aviso nunca lleva datos del estudiante.
  const cargando = estado.tipo === 'cargando' || (estado.tipo === 'error' && estado.cargando === true)
  const { boton, marcarReintento } = useReintento(cargando, destino)
  const terminar = useRef(onSesionTerminada)

  useEffect(() => { terminar.current = onSesionTerminada })
  useEffect(() => {
    const control = new AbortController()
    const senal = control.signal
    void (async () => {
      try {
        // Primero se confirma que el estudiante sigue asignado; recién entonces se piden sus pautas.
        const { estudiantes } = await cliente.misEstudiantes(senal)
        const e = estudiantes.find((x) => x.id === id)
        if (senal.aborted) return
        if (!e) { setEstado({ tipo: 'error', texto: 'Este estudiante ya no está en tus cursos.', reintentar: false }); return }
        const { pautas } = await cliente.pautasDeAula(id, senal)
        if (senal.aborted) return
        setEstado({ tipo: 'ficha', alias: e.alias, curso: e.cursoNombre, pautas })
      } catch (e) {
        if (senal.aborted) return
        const tipo = e instanceof ErrorApi ? e.tipo : 'servidor'
        if (tipo === 'sin-sesion') return terminar.current()
        setEstado({
          tipo: 'error',
          texto: tipo === 'sin-permiso' || tipo === 'no-encontrado'
            ? 'No tienes acceso a la ficha de este estudiante.'
            : textoDe(e),
          reintentar: reintentable(e),
        })
      }
    })()
    return () => control.abort()
  }, [cliente, id, intento])

  function reintentar() {
    if (cargando || estado.tipo !== 'error') return
    marcarReintento()
    setEstado({ ...estado, cargando: true })
    setIntento((n) => n + 1)
  }

  const ficha = estado.tipo === 'ficha' ? estado : null
  const volverLista = <Link className="enlace" to="/docente/estudiantes"><Icono nombre="volver" />Volver a mis estudiantes</Link>

  return (
    <MarcoEntrada institucion crisis accion={<>{volverLista}{salir}</>}>
      <h1 ref={destino} tabIndex={-1}>{ficha ? `Pautas de ${ficha.alias}` : 'Pautas de aula'}</h1>
      {ficha && <p className="entrada-texto">{ficha.curso}</p>}
      <div role="status">
        {cargando && <p>Cargando…</p>}
        {ficha && ficha.pautas.length === 0 && <p className="entrada-texto">Todavía no hay pautas aprobadas por el equipo de Inclusión para este estudiante.</p>}
      </div>
      {estado.tipo === 'error' && <AvisoError error={estado} cargando={cargando} boton={boton} onReintentar={reintentar} />}
      {ficha && ficha.pautas.length > 0 && (
        <ul className="pautas">
          {ficha.pautas.map((p, i) => (
            <li key={i} className="pauta">
              <p className="pauta-materia">{p.materia ?? 'Todas las clases'}</p>
              <p>{p.pauta}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="pautas-nota">Solo se muestran las pautas de aula aprobadas. Los informes y la historia del estudiante no se ven aquí.</p>
      {ficha && (
        <div {...zona}>
          <Acompanamiento cliente={cliente} estudiante={{ id, alias: ficha.alias }} docenteId={sesion.id}
            onSinPermiso={(texto = 'No tienes acceso a la ficha de este estudiante.') => setEstado({ tipo: 'error', texto, reintentar: false })} />
        </div>
      )}
    </MarcoEntrada>
  )
}
