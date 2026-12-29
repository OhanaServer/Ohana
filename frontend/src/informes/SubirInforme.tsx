import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { leerCursos, leerEstudiantes, type Estudiante, type FalloDirectorio } from '../api/directorio'
import type { Sesion } from '../api/sesion'
import { Icono } from '../componentes/Icono'
import { MarcoEntrada } from '../componentes/MarcoEntrada'
import '../estilos/informes.css'

type FalloVisible = Exclude<FalloDirectorio, 'sesion'> | 'ajeno'
type Props = { sesion: Sesion; salir: ReactNode; onSesionTerminada: () => void }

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

function Informe({ id, sesion, salir, onSesionTerminada }: Props & { id: string }) {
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
      {estudiante && <Formulario />}
    </MarcoEntrada>
  )
}

function Formulario() {
  return (
    <div className="informe">
      <p className="informe-aviso"><Icono nombre="atencion" /><span>Guardar y transcribir todavía no están disponibles. Nada de lo que hagas aquí se guardará.</span></p>
      <div className="permiso informe-uso">
        <h2>Para qué se usa</h2>
        <p>El equipo de DECE / Inclusión usa el informe para preparar los apoyos de este estudiante en la escuela. Ohana no hace diagnósticos.</p>
        <p>Lo que elijas queda solo en la memoria de esta página. Se borra al descartarlo, al adjuntarlo, al salir y al cerrar sesión.</p>
        <p><strong>Usa solo datos ficticios.</strong></p>
      </div>
    </div>
  )
}
