import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { ErrorApi, type ClienteOhana } from '../api/cliente'
import { leerCursos, leerEstudiantes, type Estudiante } from '../api/directorio'
import type { Sesion } from '../api/sesion'
import { Icono } from '../componentes/Icono'
import { MarcoEntrada } from '../componentes/MarcoEntrada'
import { useFocoSeguro } from '../crisis/useFocoSeguro'
import '../estilos/historial.css'
import { Diac } from './Diac'
import { leerHistorial } from './leerHistorial'
import { ListaEpisodios } from './ListaEpisodios'
import { Reporte } from './Reporte'
import { INCIERTA, ORDEN, type Episodio } from './textos'

type Props = { sesion: Sesion; cliente: ClienteOhana; salir: ReactNode; onSesionTerminada: () => void }

/** Un solo estado: un error reemplaza a la ficha y retira todos los datos del estudiante. */
type Estado =
  | { tipo: 'cargando' }
  | { tipo: 'ficha'; estudiante: Estudiante; episodios: Episodio[] }
  | { tipo: 'error'; texto: string; reintentar: boolean }

/**
 * Permiso para ver el historial después de un 403 del DIAC. Mientras no esté confirmado,
 * el historial y el reporte no están en la página.
 */
type Permiso = 'confirmado' | 'comprobando' | 'sin-conexion' | 'servidor'

/** El mismo texto si falta el permiso o si el estudiante no existe: no revela cuál de los dos es. */
const NEGADO = { tipo: 'error', texto: 'No tienes acceso a este historial.', reintentar: false } satisfies Estado
const SIN_CONEXION: Estado = { tipo: 'error', texto: 'No hay conexión con Ohana. Revisa tu internet y vuelve a intentarlo.', reintentar: true }
const SIN_SERVIDOR: Estado = { tipo: 'error', texto: 'Ohana no pudo mostrar el historial. Vuelve a intentarlo en un momento.', reintentar: true }

/** Historial ABC de un estudiante (OH-19), solo para DECE / Inclusión. Cada estudiante abre una página nueva y vacía. */
export function HistorialEstudiante(props: Props) {
  const { id = '' } = useParams()
  return <Ficha key={id} id={id} {...props} />
}

function Ficha({ id, sesion, cliente, salir, onSesionTerminada }: Props & { id: string }) {
  const { token } = sesion
  const { destino, zona } = useFocoSeguro<HTMLHeadingElement>()
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' })
  const [intento, setIntento] = useState(0)
  const [permiso, setPermiso] = useState<Permiso>('confirmado')
  const [inciertos, setInciertos] = useState<string[]>([])
  const terminar = useRef(onSesionTerminada)

  useEffect(() => { terminar.current = onSesionTerminada })
  useEffect(() => {
    const control = new AbortController()
    const senal = control.signal
    /** Al salir o cambiar de estudiante, una respuesta tardía ya no cuenta. */
    const mostrar = (nuevo: Estado) => { if (!senal.aborted) setEstado(nuevo) }
    void (async () => {
      // El id de la dirección no basta: el estudiante debe estar en el directorio de esta cuenta.
      const [cursos, lista] = await Promise.all([leerCursos(token, senal), leerEstudiantes(token, '', senal)])
      if (senal.aborted) return
      if (cursos === 'sesion' || lista === 'sesion') return terminar.current()
      if (typeof cursos === 'string' || typeof lista === 'string') {
        const fallos = [cursos, lista]
        return mostrar(fallos.includes('permiso') ? NEGADO : fallos.includes('conexion') ? SIN_CONEXION : SIN_SERVIDOR)
      }
      const estudiante = lista.find((e) => e.id === id)
      if (!estudiante || !cursos.some((c) => c.id === estudiante.cursoId && c.age_segment === 'INFANTIL')) return mostrar(NEGADO)
      try {
        mostrar({ tipo: 'ficha', estudiante, episodios: await leerHistorial(cliente, id, senal) })
      } catch (e) {
        const tipo = e instanceof ErrorApi ? e.tipo : 'servidor'
        // Con 401, el cliente ya cerró la sesión.
        if (tipo !== 'sin-sesion') mostrar(tipo === 'sin-permiso' ? NEGADO : tipo === 'sin-conexion' ? SIN_CONEXION : SIN_SERVIDOR)
      }
    })()
    return () => control.abort()
  }, [cliente, token, id, intento])

  useEffect(() => {
    if (permiso !== 'comprobando') return
    const control = new AbortController()
    cliente.reporteBasico(id, control.signal)
      .then(() => { if (!control.signal.aborted) setPermiso('confirmado') })
      .catch((e) => {
        if (control.signal.aborted) return
        const tipo = e instanceof ErrorApi ? e.tipo : 'servidor'
        if (tipo === 'sin-permiso') setEstado(NEGADO)
        else if (tipo !== 'sin-sesion') setPermiso(tipo === 'sin-conexion' ? 'sin-conexion' : 'servidor')
      })
    return () => control.abort()
  }, [cliente, id, permiso])

  function reintentar() {
    setEstado({ tipo: 'cargando' })
    setIntento((n) => n + 1)
  }

  const ficha = estado.tipo === 'ficha' ? estado : null

  return (
    <MarcoEntrada institucion accion={<><Link className="enlace" to="/inclusion"><Icono nombre="volver" />Volver al directorio</Link>{salir}</>}>
      <h1 ref={destino} tabIndex={-1}>{ficha ? `Historial de ${ficha.estudiante.alias}` : 'Historial del estudiante'}</h1>
      {ficha && <p className="entrada-texto">{ficha.estudiante.cursoNombre}</p>}
      <div className="historial-abc" {...zona}>
        <p role="status">{estado.tipo === 'cargando' && 'Cargando el historial…'}</p>
        {estado.tipo === 'error' && (
          <div className="login-error">
            <Icono nombre="alerta" /><span role="alert">{estado.texto}{estado === NEGADO && inciertos.length > 0 && ` ${INCIERTA}`}</span>
            {estado.reintentar && <button type="button" className="boton secundario" onClick={reintentar}>Reintentar</button>}
          </div>
        )}
        {ficha && (
          <>
            {permiso === 'confirmado' ? (
              <>
                <section className="historial-seccion" aria-labelledby="episodios-titulo">
                  <h2 id="episodios-titulo">Episodios registrados</h2>
                  {ficha.episodios.length === 0
                    ? <p>No hay registros de {ficha.estudiante.alias}.</p>
                    : <><p>{ficha.episodios.length === 1 ? '1 episodio' : `${ficha.episodios.length} episodios`}. {ORDEN}</p><ListaEpisodios episodios={ficha.episodios} /></>}
                </section>
                <Reporte cliente={cliente} estudiante={ficha.estudiante} episodios={ficha.episodios}
                  onEpisodios={(episodios) => setEstado({ ...ficha, episodios })} onSinPermiso={() => setEstado(NEGADO)} />
              </>
            ) : (
              <section className="historial-seccion seccion-reporte" aria-labelledby="permiso-titulo">
                <h2 id="permiso-titulo">Historial y reporte</h2>
                <p role="status">{permiso === 'comprobando' && 'Comprobando si todavía tienes permiso para ver el historial…'}</p>
                {permiso !== 'comprobando' && (
                  <div className="login-error">
                    <Icono nombre="alerta" />
                    <span role="alert">{permiso === 'sin-conexion' ? 'No hay conexión para comprobar' : 'Ohana no pudo comprobar'} si todavía tienes permiso. El historial y el reporte no se mostrarán hasta confirmarlo.</span>
                    <button type="button" className="boton secundario" onClick={() => setPermiso('comprobando')}>Reintentar</button>
                  </div>
                )}
                <p className="solo-impresion">No se puede imprimir el historial hasta confirmar el permiso.</p>
              </section>
            )}
            <Diac cliente={cliente} estudiante={ficha.estudiante} inciertos={inciertos} onIncierto={(x) => setInciertos((lista) => [...lista, x])}
              permitido={permiso === 'confirmado'} onComprobar={() => setPermiso('comprobando')} onSinPermiso={() => setEstado(NEGADO)} />
          </>
        )}
      </div>
    </MarcoEntrada>
  )
}
