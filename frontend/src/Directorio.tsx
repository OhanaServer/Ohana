import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { leerCursos, leerEstudiantes, type Curso, type Estudiante, type FalloDirectorio } from './api/directorio'
import type { Sesion } from './api/sesion'
import { Icono } from './componentes/Icono'
import { MarcoEntrada } from './componentes/MarcoEntrada'
import { Mensaje } from './componentes/Mensaje'
import type { Viaje } from './viaje'

type FalloVisible = Exclude<FalloDirectorio, 'sesion'>
type Props = { sesion: Sesion; salir: ReactNode; onSesionTerminada: () => void }

const FALLOS: Record<FalloVisible, string> = {
  conexion: 'No hay conexión con Ohana. Revisa tu internet y vuelve a intentarlo.',
  servidor: 'Ohana no pudo responder. Vuelve a intentarlo en un momento.',
  permiso: 'Tu cuenta no puede ver esta lista.',
}

/** Directorio de DECE / Inclusión: estudiantes de Inicial a 7.º EGB, con filtro por grado. */
export function Directorio({ sesion, salir, onSesionTerminada }: Props) {
  const { token } = sesion
  const { elegido } = (useLocation().state ?? {}) as Viaje
  const [cursos, setCursos] = useState<Curso[]>([])
  const [estudiantes, setEstudiantes] = useState<Estudiante[]>([])
  const [grado, setGrado] = useState('') // vacío: todos los grados
  const [intento, setIntento] = useState(0)
  const [cargando, setCargando] = useState(true)
  const [fallo, setFallo] = useState<FalloVisible | null>(null)
  const titulo = useRef<HTMLHeadingElement>(null)
  const boton = useRef<HTMLButtonElement>(null)
  const reintentando = useRef(false)
  const terminar = useRef(onSesionTerminada)

  useEffect(() => { terminar.current = onSesionTerminada })
  useEffect(() => {
    // Al cambiar de filtro se cancela la petición anterior: su respuesta ya no cuenta aunque llegue tarde.
    const control = new AbortController()
    // Con un grado elegido, los cursos ya se conocen.
    void Promise.all([grado ? null : leerCursos(token, control.signal), leerEstudiantes(token, grado, control.signal)]).then(([nuevos, lista]) => {
      if (control.signal.aborted) return
      if (nuevos === 'sesion' || lista === 'sesion') return terminar.current()
      setCargando(false)
      // Sin los cursos no se sabe quién es de Inicial a 7.º: no se muestra a nadie.
      if (typeof nuevos === 'string') return setFallo(nuevos)
      if (typeof lista === 'string') return setFallo(lista)
      setFallo(null)
      // INFANTIL es el tramo de Inicial a 7.º EGB. El grado no se deduce del nombre del curso.
      const infantiles = nuevos?.filter((c) => c.age_segment === 'INFANTIL')
      if (infantiles) setCursos(infantiles)
      setEstudiantes(lista.filter((e) => infantiles ? infantiles.some((c) => c.id === e.cursoId) : e.cursoId === grado))
    })
    return () => control.abort()
  }, [token, grado, intento])
  useEffect(() => {
    if (cargando || !reintentando.current) return
    reintentando.current = false
    // Si "Reintentar" desapareció, el foco pasa al título de la lista.
    if (!boton.current && document.activeElement === document.body) titulo.current?.focus()
  }, [cargando])

  function filtrar(nuevo: string) {
    reintentando.current = false
    setGrado(nuevo)
    setFallo(null)
    setCargando(true)
  }

  function reintentar() {
    if (cargando) return
    reintentando.current = true
    setCargando(true)
    setIntento(intento + 1)
  }

  const nombre = cursos.find((c) => c.id === grado)?.nombre
  const donde = nombre ? ` en ${nombre}` : ''
  const total = estudiantes.length
  const resultado = total === 0 ? `No hay estudiantes${donde}.` : `${total} ${total === 1 ? 'estudiante' : 'estudiantes'}${donde}`

  return (
    <MarcoEntrada institucion accion={<><Link className="enlace" to="/"><Icono nombre="volver" />Volver al inicio</Link>{salir}</>}>
      <h1 tabIndex={-1}>Espacio de Inclusión</h1>
      <Mensaje texto={elegido && elegido !== 'DECE_INCLUSION' ? 'Tu cuenta es del equipo de Inclusión, por eso abrimos el Espacio de Inclusión.' : null} />

      <div className="directorio">
        <h2 ref={titulo} tabIndex={-1}>Estudiantes de Inicial a 7.º EGB</h2>
        <Link className="enlace" to="/inclusion/importar">Importar estudiantes<Icono nombre="flecha" /></Link>
        <div className="campo">
          <label htmlFor="grado">Grado</label>
          <select id="grado" value={grado} onChange={(e) => filtrar(e.target.value)}>
            <option value="">Todos los grados</option>
            {cursos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </div>

        {/* Solo se anuncia esta línea. La lista queda fuera para que el lector de pantalla no la lea entera. */}
        <p role="status">{cargando ? 'Cargando estudiantes…' : fallo ? '' : resultado}</p>

        {fallo && (
          <div className="login-error">
            <Icono nombre="alerta" />
            <span role="alert">{cargando ? '' : fallo === 'permiso' && grado ? 'Tu cuenta no puede ver este grado. Elige otro.' : FALLOS[fallo]}</span>
            {fallo !== 'permiso' && <button ref={boton} className="boton secundario" aria-disabled={cargando} onClick={reintentar}>{cargando ? 'Cargando…' : 'Reintentar'}</button>}
          </div>
        )}

        {!cargando && !fallo && total > 0 && (
          <ul>
            {estudiantes.map((e) => (
              <li key={e.id} className="tarjeta-estudiante">
                <h3>{e.alias}</h3>
                <p>{e.cursoNombre}</p>
                <Link className="enlace" to={`/inclusion/estudiantes/${e.id}/historial`} aria-label={`Ver historial de ${e.alias}`}>Ver historial<Icono nombre="flecha" /></Link>
                <Link className="enlace" to={`/inclusion/estudiantes/${e.id}/informe`} aria-label={`Agregar informe de ${e.alias}`}>Agregar informe<Icono nombre="flecha" /></Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </MarcoEntrada>
  )
}
