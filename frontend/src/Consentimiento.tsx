import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { crearNino, decidirBase, leerAviso, leerNinos, type Aviso, type Constancia, type Decision, type Fallo, type FalloEnvio, type Finalidad, type Nino } from './api/consentimiento'
import type { Sesion } from './api/sesion'
import { CampoTexto } from './componentes/CampoTexto'
import { Icono } from './componentes/Icono'
import { MarcoEntrada } from './componentes/MarcoEntrada'

type FalloVisible = Exclude<Fallo, 'sesion'>
type EnvioVisible = Exclude<FalloEnvio, 'sesion'>
type Ficha = Nino & { retirado: boolean; constancia: Constancia | null; reciente: boolean }

const FALLOS: Record<FalloVisible, string> = {
  conexion: 'No hay conexión con Ohana. Revisa tu internet y vuelve a intentarlo.',
  servidor: 'Ohana no pudo responder. Vuelve a intentarlo en un momento.',
}

const FALLOS_ENVIO: Record<EnvioVisible, string> = {
  sinRed: 'No hay conexión. No se envió ni cambió nada. Revisa tu internet y vuelve a intentarlo.',
  incierto: 'Ohana no confirmó el cambio, por eso no lo damos por guardado.',
  datos: 'Ohana no aceptó los datos. No cambió nada. Revísalos y vuelve a intentarlo.',
  permiso: 'Tu cuenta no puede hacer este cambio. No cambió nada.',
  conflicto: 'El aviso cambió y no se guardó nada. Vuelve a leerlo antes de decidir.',
}

const OPCIONALES: { finalidad: Exclude<Finalidad, 'REGISTRO_ABC'>; titulo: string }[] = [
  { finalidad: 'INTERVENCION', titulo: 'Apoyo en la escuela' },
  { finalidad: 'HISTORIAL', titulo: 'Ver el historial' },
]

const ALIAS = /^[\p{L}\p{M} -]{1,40}$/u // igual que en el contrato
const FECHA = new Intl.DateTimeFormat('es-EC', { dateStyle: 'long', timeStyle: 'short' })

type Props = { sesion: Sesion; salir: ReactNode; onSesionTerminada: () => void }

export function Consentimiento({ sesion, salir, onSesionTerminada }: Props) {
  const { token, id: titularId } = sesion
  const [aviso, setAviso] = useState<Aviso | FalloVisible | null>(null)
  const [fichas, setFichas] = useState<Ficha[]>([])
  const [falloNinos, setFalloNinos] = useState<FalloVisible | null>(null)
  const [cargando, setCargando] = useState(true)
  const [intento, setIntento] = useState(0)
  const [enviando, setEnviando] = useState('')
  const [error, setError] = useState<{ donde: string; motivo: EnvioVisible } | null>(null)
  const ocupado = useRef(false) // frena el doble envío antes de que la pantalla se actualice
  const alCargar = useRef('')
  const terminar = useRef(onSesionTerminada)

  useEffect(() => { terminar.current = onSesionTerminada })
  useEffect(() => {
    const control = new AbortController()
    void Promise.all([leerAviso(control.signal), leerNinos(token, control.signal)]).then(([nuevoAviso, ninos]) => {
      if (control.signal.aborted) return
      if (ninos === 'sesion' || nuevoAviso === 'sesion') return terminar.current()
      setCargando(false)
      setAviso(nuevoAviso)
      setFalloNinos(typeof ninos === 'string' ? ninos : null)
      // Un niño retirado ya no viene en la lista: se conserva aquí hasta salir de la página.
      // Incluye el retiro que se guardó pero cuya respuesta se perdió.
      if (typeof ninos !== 'string') {
        setFichas((antes) => [
          ...ninos.map((n) => antes.find((f) => f.id === n.id && !f.retirado) ?? { ...n, retirado: false, constancia: null, reciente: false }),
          ...antes.filter((f) => !ninos.some((n) => n.id === f.id))
            .map((f) => f.retirado ? f : { ...f, retirado: true, constancia: null, reciente: false }),
        ])
      }
    })
    return () => control.abort()
  }, [token, intento])
  useEffect(() => {
    if (cargando || !alCargar.current) return
    enfocar(alCargar.current)
    alCargar.current = ''
  }, [cargando])

  function recargar(foco: string) {
    if (cargando || ocupado.current) return
    alCargar.current = foco
    setError(null)
    setCargando(true)
    setIntento(intento + 1)
  }

  /** Ejecuta un solo envío a la vez. Devuelve null si falló o si la sesión terminó. */
  async function enviar<T extends object>(donde: string, accion: () => Promise<T | FalloEnvio>): Promise<T | null> {
    if (ocupado.current || cargando) return null
    ocupado.current = true
    setEnviando(donde)
    setError(null)
    const resultado = await accion()
    ocupado.current = false
    setEnviando('')
    if (typeof resultado !== 'string') return resultado as T
    if (resultado === 'sesion') terminar.current()
    else setError({ donde, motivo: resultado as EnvioVisible })
    return null
  }

  async function crear(version: string, alias: string, edad: number) {
    const creado = await enviar('nuevo', () => crearNino(token, alias, edad, version))
    if (!creado) return false
    setFichas((antes) => [...antes.filter((f) => f.id !== creado.nino.id), { ...creado.nino, retirado: false, constancia: creado.constancia, reciente: true }])
    return true
  }

  async function decidir(version: string, id: string, decision: Decision) {
    const constancia = await enviar(id, () => decidirBase(token, id, titularId, decision, version))
    if (!constancia) return false
    setFichas((antes) => antes.map((f) => f.id === id ? { ...f, retirado: decision === 'RETIRAR', constancia, reciente: true } : f))
    return true
  }

  const falloLectura = (que: string, motivo: FalloVisible) => (
    <div role="alert" className="login-error">
      <Icono nombre="alerta" /><span>{que} {FALLOS[motivo]}</span>
      <button className="boton secundario" aria-disabled={cargando} onClick={() => recargar('permisos')}>{cargando ? 'Cargando…' : 'Reintentar'}</button>
    </div>
  )

  const falloEnvio = (donde: string) => (
    <div role="alert">
      {error?.donde === donde && (
        <div className="login-error">
          <Icono nombre="alerta" />
          <span>{FALLOS_ENVIO[error.motivo]}{error.motivo === 'incierto' && ' Actualiza la lista para ver cómo quedó antes de repetirlo.'}</span>
          {error.motivo === 'conflicto' && <button className="boton secundario" onClick={() => recargar('aviso')}>Volver a leer el aviso</button>}
          {error.motivo === 'incierto' && <button className="boton secundario" onClick={() => recargar('ninos')}>Actualizar la lista</button>}
        </div>
      )}
    </div>
  )

  return (
    <MarcoEntrada institucion accion={<><Link className="enlace" to="/familia"><Icono nombre="volver" />Volver al Espacio familiar</Link>{salir}</>}>
      <h1 tabIndex={-1}>Permisos sobre los datos</h1>
      <p role="status">{cargando ? 'Cargando el aviso…' : ''}</p>

      <div id="permisos" className="permisos" tabIndex={-1} role="group" aria-label="Aviso y permisos">
        {typeof aviso === 'string' && falloLectura('No pudimos mostrar el aviso, por eso no puedes aceptar permisos ahora.', aviso)}
        {aviso && typeof aviso !== 'string' && (
          <>
            <div className="permiso">
              <h2 id="aviso" tabIndex={-1}>Qué hace Ohana</h2>
              <p><strong>{aviso.alcance}</strong></p>
              <p>{aviso.acceso}</p>
              <p>Versión del aviso: {aviso.version}</p>
            </div>

            <div className="permiso">
              <h2 id="ninos" tabIndex={-1}>Niños de tu cuenta</h2>
              {falloNinos ? falloLectura('No pudimos cargar a los niños de tu cuenta.', falloNinos) : fichas.length === 0 && <p>Todavía no hay niños con el permiso base aceptado.</p>}
              {fichas.map((f) => (
                <FichaNino key={f.id} ficha={f} aviso={aviso} enviando={enviando === f.id} error={falloEnvio(f.id)}
                  onDecidir={(decision) => decidir(aviso.version, f.id, decision)} />
              ))}
            </div>

            {!falloNinos && <NinoNuevo aviso={aviso} enviando={enviando === 'nuevo'} error={falloEnvio('nuevo')} onAceptar={(alias, edad) => crear(aviso.version, alias, edad)} />}

            {OPCIONALES.map(({ finalidad, titulo }) => (
              <div key={finalidad} className="permiso">
                <p className="permiso-tipo">Permiso opcional</p>
                <h2 id={`titulo-${finalidad}`}>{titulo}</h2>
                <p>{aviso.finalidades[finalidad]}</p>
                {/* TODO (OH-30): se da a una persona concreta (destinatarioId) y la API no tiene cómo listarlas. */}
                <button className="interruptor" role="switch" aria-checked={false} aria-disabled aria-labelledby={`titulo-${finalidad}`} aria-describedby={`falta-${finalidad}`}>
                  <span className="riel" aria-hidden="true" />Desactivado
                </button>
                <p id={`falta-${finalidad}`}><strong>Falta elegir a la persona que tendrá este permiso.</strong> Todavía no se puede activar.</p>
              </div>
            ))}

            <div className="permiso">
              <h2>Cómo retirar un permiso</h2>
              <p>{aviso.retiro}</p>
              <p>Para retirar el permiso base, usa el botón "Retirar permiso" junto al alias del niño.</p>
            </div>
          </>
        )}

        <div className="permiso">
          <h2>Ayuda en una crisis</h2>
          <p>Puedes usarla siempre, aunque rechaces todos los permisos.</p>
          <Link className="boton-crisis" to="/crisis">Abrir la ayuda</Link>
        </div>
      </div>
    </MarcoEntrada>
  )
}

function enfocar(id: string) {
  const elemento = document.getElementById(id)
  const mostrar = () => {
    // Detiene un desplazamiento suave que siga en marcha: si no, se llevaría la vista a otra parte.
    window.scrollTo({ top: window.scrollY, behavior: 'instant' })
    elemento?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }
  elemento?.focus({ preventScroll: true })
  mostrar()
  requestAnimationFrame(() => requestAnimationFrame(mostrar))
}

type PropsFicha = { ficha: Ficha; aviso: Aviso; enviando: boolean; error: ReactNode; onDecidir: (decision: Decision) => Promise<boolean> }

function FichaNino({ ficha, aviso, enviando, error, onDecidir }: PropsFicha) {
  const { id, alias, edad, retirado, constancia, reciente } = ficha
  const [confirmando, setConfirmando] = useState(false)
  const foco = useRef('')

  // Los botones cambian: el foco pasa a lo que acaba de aparecer.
  useEffect(() => {
    if (foco.current) enfocar(foco.current)
    foco.current = ''
  }, [confirmando, constancia])

  async function decidir(decision: Decision) {
    if (enviando) return
    foco.current = `estado-${id}`
    if (await onDecidir(decision)) setConfirmando(false)
    else foco.current = ''
  }

  function preguntar(si: boolean) {
    if (enviando) return
    foco.current = si ? `confirmar-${id}` : `retirar-${id}`
    setConfirmando(si)
  }

  return (
    <div className="ficha" role="group" aria-labelledby={`nino-${id}`}>
      <h3 id={`nino-${id}`}>{alias}, {edad} años</h3>
      <div id={`estado-${id}`} tabIndex={-1} className="ficha-estado">
        <p><strong>{retirado ? 'Permiso base retirado' : 'Permiso base aceptado'}</strong></p>
        {constancia && <p>Versión del aviso {constancia.version}. {FECHA.format(new Date(constancia.momento))}</p>}
        {reciente && !constancia && <p>Versión del aviso {aviso.version}. Se guardó, pero no pudimos leer la fecha.</p>}
        {retirado && <p>Cuando salgas de esta página, {alias} ya no aparecerá aquí y no podrás volver a aceptar.</p>}
      </div>

      {retirado ? (
        <button className="boton secundario" aria-disabled={enviando} onClick={() => void decidir('ACEPTAR')}>{enviando ? 'Enviando…' : 'Volver a aceptar'}</button>
      ) : !confirmando ? (
        <button id={`retirar-${id}`} className="boton secundario" onClick={() => preguntar(true)}>Retirar permiso</button>
      ) : (
        <div className="confirmar" role="group" aria-labelledby={`confirmar-${id}`}>
          <h4 id={`confirmar-${id}`} tabIndex={-1}>¿Retirar el permiso de {alias}?</h4>
          <p>{aviso.retiro}</p>
          <p>Podrás volver a aceptar solo mientras sigas en esta página.</p>
          <div className="decisiones">
            <button className="boton secundario" aria-disabled={enviando} onClick={() => void decidir('RETIRAR')}>{enviando ? 'Enviando…' : 'Sí, retirar'}</button>
            <button className="boton secundario" aria-disabled={enviando} onClick={() => preguntar(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {error}
    </div>
  )
}

type PropsNuevo = { aviso: Aviso; enviando: boolean; error: ReactNode; onAceptar: (alias: string, edad: number) => Promise<boolean> }

function NinoNuevo({ aviso, enviando, error, onAceptar }: PropsNuevo) {
  const [mal, setMal] = useState({ alias: false, edad: false })
  const [aviseRechazo, setAviseRechazo] = useState(false)
  const [creado, setCreado] = useState(0)
  const formulario = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (creado) enfocar(document.querySelector('.ficha:last-of-type .ficha-estado')?.id ?? 'ninos')
  }, [creado])

  async function aceptar() {
    if (enviando || !formulario.current) return
    const datos = new FormData(formulario.current)
    const alias = String(datos.get('alias')).trim()
    const edad = String(datos.get('edad')).trim()
    const errores = { alias: !ALIAS.test(alias), edad: !/^[3-8]$/.test(edad) }
    setMal(errores)
    setAviseRechazo(false)
    if (errores.alias || errores.edad) {
      formulario.current.querySelector<HTMLInputElement>(`[name=${errores.alias ? 'alias' : 'edad'}]`)?.focus()
      return
    }
    if (!(await onAceptar(alias, Number(edad)))) return
    formulario.current?.reset()
    setCreado((n) => n + 1)
  }

  function rechazar() {
    if (enviando) return
    formulario.current?.reset()
    setMal({ alias: false, edad: false })
    setAviseRechazo(true)
  }

  // Los botones no son de envío: pulsar Enter en un campo no acepta el permiso.
  return (
    <form ref={formulario} className="permiso" noValidate autoComplete="off" aria-labelledby="permiso-base" onSubmit={(e) => e.preventDefault()}>
      <p className="permiso-tipo">Permiso base para un niño nuevo</p>
      <h2 id="permiso-base">Registro para dar apoyos</h2>
      <p>{aviso.finalidades.REGISTRO_ABC}</p>
      <CampoTexto etiqueta="Alias" name="alias" maxLength={40} readOnly={enviando} ayuda="Un apodo. No escribas su nombre real."
        error={mal.alias ? 'Escribe un alias. Usa solo letras, espacios o guiones.' : undefined} />
      <CampoTexto etiqueta="Edad" name="edad" inputMode="numeric" maxLength={2} readOnly={enviando} ayuda="De 3 a 8 años."
        error={mal.edad ? 'Escribe una edad de 3 a 8.' : undefined} />
      <div className="decisiones">
        <button type="button" className="boton secundario" aria-disabled={enviando} onClick={() => void aceptar()}>{enviando ? 'Enviando…' : 'Aceptar'}</button>
        <button type="button" className="boton secundario" aria-disabled={enviando} onClick={rechazar}>Rechazar</button>
      </div>
      <div role="status">{aviseRechazo && <p><strong>Rechazaste el permiso. No se guardó ni se envió nada.</strong></p>}</div>
      {error}
    </form>
  )
}
