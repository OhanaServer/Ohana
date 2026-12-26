import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router'
import { iniciarSesion, type MotivoError, type Sesion } from './api/sesion'
import { CampoTexto } from './componentes/CampoTexto'
import { Icono } from './componentes/Icono'
import { MarcoEntrada } from './componentes/MarcoEntrada'
import { Mensaje } from './componentes/Mensaje'
import type { Viaje } from './viaje'

const MENSAJES: Record<MotivoError, string> = {
  credenciales: 'Correo o clave incorrectos',
  conexion: 'No hay conexión con Ohana. Revisa tu internet y vuelve a intentarlo.',
  servidor: 'Ohana no pudo responder. Vuelve a intentarlo en un momento.',
}

type Props = { vencida: boolean; onEntrar: (sesion: Sesion) => void }

export function Login({ vencida, onEntrar }: Props) {
  const { portada } = (useLocation().state ?? {}) as Viaje
  const [vacios, setVacios] = useState({ correo: false, clave: false })
  const [error, setError] = useState<MotivoError | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [visible, setVisible] = useState(false)
  const peticion = useRef<AbortController | null>(null)
  const alerta = useRef<HTMLDivElement>(null)

  // Si la persona sale de la pantalla, la respuesta pendiente se descarta.
  useEffect(() => () => peticion.current?.abort(), [])
  useEffect(() => {
    if (error) alerta.current?.scrollIntoView({ block: 'nearest' })
  }, [error])

  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (enviando) return
    const formulario = e.currentTarget
    const datos = new FormData(formulario)
    const correo = String(datos.get('correo')).trim()
    const clave = String(datos.get('clave'))
    setVacios({ correo: !correo, clave: !clave })
    setError(null)
    if (!correo || !clave) {
      formulario.querySelector<HTMLInputElement>(`[name=${correo ? 'clave' : 'correo'}]`)?.focus()
      return
    }

    setVisible(false)
    setEnviando(true)
    const control = new AbortController()
    peticion.current = control
    const resultado = await iniciarSesion(correo, clave, control.signal)
    if (control.signal.aborted) return
    setEnviando(false)
    if ('sesion' in resultado) onEntrar(resultado.sesion)
    else setError(resultado.error)
  }

  return (
    <MarcoEntrada institucion accion={<Link className="enlace" to={portada ? '/' : '/entrada'}><Icono nombre="volver" />{portada ? 'Volver al inicio' : 'Volver a la entrada'}</Link>}>
      <h1 tabIndex={-1}>Inicia sesión</h1>
      <Mensaje texto={vencida ? 'Tu sesión terminó porque pasó el tiempo permitido. Vuelve a entrar para continuar.' : null} />
      <p className="entrada-texto">Usa el correo y la clave que te dio tu institución. Ohana abrirá el espacio de tu cuenta.</p>
      {import.meta.env.DEV && import.meta.env.MODE === 'prueba' && (
        <p className="entrada-texto"><strong>Modo de prueba:</strong> usa las cuentas ficticias del README.</p>
      )}

      <form className="login" method="post" noValidate onSubmit={enviar}>
        <CampoTexto etiqueta="Correo" name="correo" type="email" autoComplete="username" error={vacios.correo ? 'Escribe tu correo.' : undefined} />
        <div>
          <CampoTexto etiqueta="Clave" name="clave" type={visible ? 'text' : 'password'} autoComplete="current-password" autoCapitalize="none" spellCheck={false}
            ayuda="Tiene entre 12 y 128 caracteres." error={vacios.clave ? 'Escribe tu clave.' : undefined} />
          <button type="button" className="enlace" onClick={() => setVisible(!visible)}>{visible ? 'Ocultar clave' : 'Mostrar clave'}</button>
        </div>
        <div ref={alerta} role="alert">
          {error && <p className="login-error"><Icono nombre="alerta" /><span>{MENSAJES[error]}</span></p>}
        </div>
        <button className="boton" aria-disabled={enviando}>{enviando ? 'Entrando…' : error === 'conexion' ? 'Reintentar' : 'Entrar'}</button>
      </form>
    </MarcoEntrada>
  )
}
