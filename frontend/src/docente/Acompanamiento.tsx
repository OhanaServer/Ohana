import { useEffect, useId, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import { ErrorApi, type ClienteOhana, type Observacion } from '../api/cliente'
import { Icono } from '../componentes/Icono'
import { SEGUNDOS_VOZ } from './pcm'
import { useDictado, type EstadoDictado } from './useDictado'

const MAX_CONSULTA = 500
const MAX_OBSERVACION = 2000

type Props = {
  cliente: ClienteOhana
  estudiante: { id: string; alias: string }
  docenteId: string
  /** El servidor ya no permite ver a este estudiante: la ficha retira todos sus datos. */
  onSinPermiso: (texto?: string) => void
}

/**
 * Chat pedagógico y observaciones de aula de un estudiante (OH-42).
 *
 * Se monta una vez por ficha, así la conversación y los borradores nunca pasan a otro estudiante.
 * Al salir se cancelan las lecturas, el chat y el dictado. Guardar una observación no se cancela.
 */
export function Acompanamiento({ cliente, estudiante, docenteId, onSinPermiso }: Props) {
  const [consulta, setConsulta] = useState('')
  const [observacion, cambiarObservacion] = useState('')
  const [bloqueada, setBloqueada] = useState(false)
  /** Para el dictado: una observación confirmada ya no cambia, aunque llegue un texto. */
  const setObservacion: typeof cambiarObservacion = (t) => { if (!bloqueada) cambiarObservacion(t) }

  /** Devuelve true si el error ya quedó atendido. Con 401, el cliente cierra la sesión por su cuenta. */
  function atender(e: unknown) {
    if (!(e instanceof ErrorApi)) return false
    if (e.tipo === 'sin-permiso') onSinPermiso()
    return e.tipo === 'sin-permiso' || e.tipo === 'sin-sesion'
  }

  const dictado = useDictado<string>({
    transcribir: (pcm, senal) => cliente.dictar(estudiante.id, pcm, senal),
    // Se agrega a lo que ya estaba escrito: así se dictan textos largos por partes.
    alResultado: (texto, campo) => (campo === 'consulta' ? setConsulta : setObservacion)((t) => (t.trim() ? `${t.trimEnd()} ${texto}` : texto)),
    alError: atender,
  })
  const comun = { cliente, estudiante, atender, dictado }

  return (
    <>
      <Chat {...comun} texto={consulta} onTexto={setConsulta} />
      <Observaciones {...comun} docenteId={docenteId} onSinPermiso={onSinPermiso} texto={observacion} onTexto={cambiarObservacion}
        bloqueada={bloqueada} onBloquear={setBloqueada} />
    </>
  )
}

type Dictado = ReturnType<typeof useDictado<string>>
type Comun = Pick<Props, 'cliente' | 'estudiante'> & {
  atender: (e: unknown) => boolean
  dictado: Dictado
  texto: string
  onTexto: Dispatch<SetStateAction<string>>
}

const AVISOS: Partial<Record<EstadoDictado, string>> = {
  pidiendo: 'Esperando el permiso del micrófono…',
  escuchando: `Escuchando. Tienes hasta ${SEGUNDOS_VOZ} segundos.`,
  procesando: 'Pasando tu voz a texto…',
  listo: 'Listo. Revisa y corrige el texto. Todavía no se ha enviado.',
  denegado: 'No se dio permiso al micrófono. Puedes escribir el texto.',
  'sin-microfono': 'No hay un micrófono disponible. Puedes escribir el texto.',
  'no-entendido': 'No se entendió lo que dijiste. Inténtalo otra vez o escribe el texto.',
  'no-disponible': 'El dictado no está disponible ahora. Puedes escribir el texto.',
}

/** Mientras se escucha o se pasa a texto no se envía: el texto podría quedar incompleto. */
const dictando = (d: Dictado, campo: string) => d.campo === campo && (d.estado === 'escuchando' || d.estado === 'procesando')

/** Si el dictado todavía no empezó, enviar lo cancela: nada llega después a un texto ya confirmado. */
function cerrarDictado(d: Dictado, campo: string) {
  if (d.campo === campo && d.estado === 'pidiendo') d.cancelar('apagado')
}

type CampoProps = {
  nombre: string
  etiqueta: string
  ayuda: string
  maximo: number
  texto: string
  onTexto: (texto: string) => void
  dictado: Dictado
  fijo?: boolean
}

/** Campo para escribir o dictar. El estado del dictado se anuncia con texto y no mueve el foco. */
function CampoDictado({ nombre, etiqueta, ayuda, maximo, texto, onTexto, dictado, fijo = false }: CampoProps) {
  const id = useId()
  const propio = dictado.campo === nombre
  const escuchando = propio && dictado.estado === 'escuchando'
  const ocupado = !escuchando && ['pidiendo', 'escuchando', 'procesando'].includes(dictado.estado)
  const largo = texto.trim().length
  const excede = largo > maximo
  const accion = escuchando ? 'Terminar dictado' : 'Dictar'
  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      <p id={`${id}-ayuda`}>{ayuda}</p>
      <textarea id={id} name={nombre} rows={3} value={texto} readOnly={fijo} onChange={(e) => onTexto(e.target.value)}
        aria-describedby={`${id}-ayuda ${id}-largo`} aria-invalid={excede || undefined} />
      <p id={`${id}-largo`} className={excede ? 'campo-error' : undefined}>
        {excede && <Icono nombre="alerta" />}<span>{largo} de {maximo} letras{excede && '. Acorta el texto para continuar.'}</span>
      </p>
      <button type="button" className="boton secundario dictar" aria-label={`${accion}: ${etiqueta}`} aria-disabled={ocupado || fijo}
        onClick={() => { if (escuchando) dictado.terminar(); else if (!ocupado && !fijo) void dictado.iniciar(nombre) }}>
        {accion}
      </button>
      <p role="status">{propio && AVISOS[dictado.estado]}</p>
    </div>
  )
}

type Turno = { pregunta: string; respuesta: string }

function Chat({ cliente, estudiante, atender, dictado, texto, onTexto }: Comun) {
  const [turnos, setTurnos] = useState<Turno[]>([])
  const [aviso, setAviso] = useState('')
  const [error, setError] = useState('')
  const enCurso = useRef<AbortController | null>(null)
  useEffect(() => () => enCurso.current?.abort(), [])

  async function preguntar(e: FormEvent) {
    e.preventDefault()
    const pregunta = texto.trim()
    if (enCurso.current || pregunta.length > MAX_CONSULTA || dictando(dictado, 'consulta')) return
    if (!pregunta) return setError('Escribe o dicta tu pregunta.')
    cerrarDictado(dictado, 'consulta')
    const control = new AbortController()
    enCurso.current = control
    setError('')
    setAviso('Buscando una sugerencia…')
    try {
      const { respuesta } = await cliente.chat(estudiante.id, pregunta, control.signal)
      if (control.signal.aborted) return
      setTurnos((t) => [...t, { pregunta, respuesta }])
      setAviso(`Sugerencia: ${respuesta}`)
      // Si mientras tanto se escribió otra cosa, se conserva.
      onTexto((actual) => (actual.trim() === pregunta ? '' : actual))
    } catch (fallo) {
      if (control.signal.aborted) return
      setAviso('')
      if (atender(fallo)) return
      setError(fallo instanceof ErrorApi && fallo.tipo === 'datos-invalidos'
        ? 'Revisa tu pregunta e inténtalo de nuevo.'
        : 'El chat no está disponible ahora. Tu pregunta sigue escrita para que la envíes otra vez. También puedes usar las pautas y anotar observaciones.')
    } finally {
      enCurso.current = null
    }
  }

  return (
    <section className="acompanar" aria-labelledby="chat-titulo">
      <h2 id="chat-titulo">Chat pedagógico</h2>
      <p>Pregunta qué hacer en clase con {estudiante.alias}. Las respuestas son sugerencias: revísalas antes de usarlas. No se guardan.</p>
      {turnos.length > 0 && (
        <ol className="turnos">
          {turnos.map((t, i) => (
            <li key={i}>
              <p className="turno-pregunta"><strong>Tú:</strong> {t.pregunta}</p>
              <p className="turno-respuesta"><strong>Sugerencia:</strong> {t.respuesta}</p>
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={preguntar}>
        <CampoDictado nombre="consulta" etiqueta="Tu pregunta" ayuda="Por ejemplo: ¿qué hago si llora?" maximo={MAX_CONSULTA}
          texto={texto} onTexto={onTexto} dictado={dictado} />
        <button className="boton" aria-disabled={aviso === 'Buscando una sugerencia…' || dictando(dictado, 'consulta')}>Preguntar</button>
      </form>
      {/* La respuesta ya se lee en la conversación: aquí solo se anuncia al lector de pantalla. */}
      <p role="status" className={aviso.startsWith('Sugerencia') ? 'solo-lector' : undefined}>{aviso}</p>
      <div role="alert">{error && <p className="login-error"><span>{error}</span></p>}</div>
    </section>
  )
}

const FECHA = new Intl.DateTimeFormat('es-EC', { dateStyle: 'medium', timeStyle: 'short' })

type Guardado = 'editando' | 'guardando' | 'guardada' | 'incierta' | 'comprobando'

type ObservacionesProps = Comun & Pick<Props, 'docenteId' | 'onSinPermiso'> & {
  bloqueada: boolean
  onBloquear: (si: boolean) => void
}

function Observaciones({ cliente, estudiante, docenteId, onSinPermiso, atender, dictado, texto, onTexto, bloqueada, onBloquear }: ObservacionesProps) {
  const [lista, setLista] = useState<Observacion[] | null>(null)
  const [fallaLista, setFallaLista] = useState(false)
  const [estado, setEstado] = useState<Guardado>('editando')
  const [error, setError] = useState('')
  // Se comprobó al menos una vez y no está: recién entonces se ofrece guardarla otra vez.
  const [ausente, setAusente] = useState(false)
  const [intento, setIntento] = useState(0)
  const ocupado = useRef(false)
  /** Envío sin confirmar: el texto y las observaciones que ya existían antes de enviarlo. */
  const pendiente = useRef<{ texto: string; previas: Set<string> } | null>(null)
  const vista = useRef<AbortController | null>(null)
  /** Cambia cada vez que se muestra una lista más nueva: una lectura anterior que llega tarde no la reemplaza. */
  const version = useRef(0)
  const alFallar = useRef(atender)
  useEffect(() => { alFallar.current = atender })

  useEffect(() => {
    const control = new AbortController()
    vista.current = control
    const turno = version.current
    const vigente = () => !control.signal.aborted && turno === version.current
    cliente.observaciones(estudiante.id, control.signal)
      .then((o) => { if (vigente()) { setLista(o); setFallaLista(false) } })
      .catch((e) => { if (!control.signal.aborted && !alFallar.current(e) && vigente()) setFallaLista(true) })
    return () => control.abort()
  }, [cliente, estudiante.id, intento])

  function mostrar(nuevas: Observacion[]) {
    version.current += 1
    setLista(nuevas)
    setFallaLista(false)
  }

  function confirmada(nuevas: Observacion[]) {
    pendiente.current = null
    mostrar(nuevas)
    setError('')
    setAusente(false)
    onTexto('')
    onBloquear(false)
    setEstado('guardada')
  }

  /** Solo cuando consta que el servidor no la guardó: no se llegó a enviar o la rechazó. */
  function noGuardada(motivo: string) {
    pendiente.current = null
    onBloquear(false)
    setEstado('editando')
    setError(`La observación no se guardó. ${motivo}`)
  }

  function sinConfirmar(texto: string) {
    setEstado('incierta')
    setError(texto)
  }

  /**
   * La API no tiene clave de idempotencia en esta ruta, así que un reenvío a ciegas podría duplicar.
   * Si se pierde la respuesta, se busca la observación en la lista del servidor. Que no aparezca no
   * prueba que no se guardó: el envío puede terminar después. Por eso el estado sigue incierto.
   * Devuelve la lista solo si se pudo leer y la observación no está.
   */
  async function comprobar(): Promise<Observacion[] | null> {
    const p = pendiente.current
    if (!p) return null
    try {
      const actuales = await cliente.observaciones(estudiante.id)
      if (vista.current?.signal.aborted) return null
      if (actuales.some((o) => !p.previas.has(o.id) && o.autorId === docenteId && o.texto === p.texto)) {
        confirmada(actuales)
        return null
      }
      mostrar(actuales)
      setAusente(true)
      sinConfirmar('La observación todavía no aparece, pero podría llegar en un momento. Vuelve a comprobar. Si la guardas otra vez, podría quedar repetida.')
      return actuales
    } catch (e) {
      if (vista.current?.signal.aborted) return null
      if (e instanceof ErrorApi && e.tipo === 'sin-permiso') onSinPermiso('No pudimos confirmar si la observación se guardó. Ya no tienes acceso a este estudiante.')
      else if (!atender(e)) sinConfirmar('No pudimos confirmar si la observación se guardó. Compruébalo antes de volver a guardarla.')
      return null
    }
  }

  async function enviar(previas: Observacion[] | null) {
    // Otro envío de esta misma observación quedó sin respuesta: un rechazo ahora no prueba que no se guardó.
    const incierto = pendiente.current !== null
    try {
      previas ??= await cliente.observaciones(estudiante.id)
      if (vista.current?.signal.aborted) return
      // Sin red no se llega a enviar, así que se puede afirmar que no se guardó.
      if (!incierto && navigator.onLine === false) return noGuardada('No hay conexión. Tu texto sigue aquí.')
      // El texto queda fijo desde aquí: todos los reintentos envían exactamente lo que se confirmó.
      pendiente.current ??= { texto: texto.trim(), previas: new Set(previas.map((o) => o.id)) }
      const nueva = await cliente.registrarObservacion(estudiante.id, pendiente.current.texto)
      if (vista.current?.signal.aborted) return
      confirmada([nueva, ...previas])
    } catch (e) {
      if (vista.current?.signal.aborted) return
      const tipo = e instanceof ErrorApi ? e.tipo : 'servidor'
      if (tipo === 'sin-permiso') {
        return onSinPermiso(`${incierto ? 'No pudimos confirmar si la observación se guardó' : 'La observación no se guardó'}. Ya no tienes acceso a este estudiante.`)
      }
      if (atender(e)) return
      if (!pendiente.current) return noGuardada('No hay conexión con Ohana. Tu texto sigue aquí.')
      if (incierto || tipo === 'sin-conexion' || tipo === 'servidor') { await comprobar(); return }
      noGuardada('Revisa el texto e inténtalo de nuevo.')
    }
  }

  /** Una sola operación a la vez, aunque se pulse varias veces. */
  async function ocupar(en: 'guardando' | 'comprobando', operacion: () => Promise<unknown>) {
    if (ocupado.current) return
    ocupado.current = true
    setEstado(en)
    onBloquear(true)
    await operacion()
    ocupado.current = false
  }

  /** El docente ya leyó que podría repetirse. Aun así, primero se busca por si llegó mientras tanto. */
  const guardarOtraVez = () => ocupar('comprobando', async () => {
    const actuales = await comprobar()
    if (!actuales) return
    setEstado('guardando')
    await enviar(actuales)
  })

  async function guardar(e: FormEvent) {
    e.preventDefault()
    if (ocupado.current || dictando(dictado, 'observacion')) return
    const largo = texto.trim().length
    if (largo > MAX_OBSERVACION) return
    if (!largo) return setError('Escribe o dicta la observación.')
    cerrarDictado(dictado, 'observacion')
    // Al comprobar, el aviso sigue a la vista hasta saber el resultado.
    if (!pendiente.current) { setError(''); setAusente(false) }
    await (pendiente.current ? ocupar('comprobando', comprobar) : ocupar('guardando', () => enviar(lista)))
  }

  const enCurso = estado === 'guardando' || estado === 'comprobando'

  return (
    <section className="acompanar" aria-labelledby="observaciones-titulo">
      <h2 id="observaciones-titulo">Observaciones de aula</h2>
      <p>Anota lo que viste en clase. Se guarda solo el texto que confirmes, con la fecha de hoy. No escribas nombres completos ni datos médicos.</p>
      <form onSubmit={guardar}>
        <CampoDictado nombre="observacion" etiqueta={`Observación sobre ${estudiante.alias}`} ayuda="Por ejemplo: pidió una pausa y luego volvió a la actividad."
          maximo={MAX_OBSERVACION} texto={texto} onTexto={(t) => { onTexto(t); if (estado === 'guardada') setEstado('editando') }} dictado={dictado} fijo={bloqueada} />
        <div className="acompanar-acciones">
          <button className="boton" aria-disabled={enCurso || dictando(dictado, 'observacion')}>
            {estado === 'incierta' || estado === 'comprobando' ? 'Comprobar si se guardó' : 'Confirmar y guardar'}
          </button>
          {ausente && <button type="button" className="boton secundario" aria-disabled={enCurso} onClick={guardarOtraVez}>Guardar otra vez</button>}
        </div>
      </form>
      <p role="status">
        {estado === 'guardando' && 'Guardando…'}
        {estado === 'comprobando' && 'Comprobando…'}
        {estado === 'guardada' && texto === '' && !dictando(dictado, 'observacion') && `La observación de ${estudiante.alias} quedó guardada.`}
      </p>
      <div role="alert">{error && <p className="login-error"><span>{error}</span></p>}</div>

      <h3>Últimas observaciones</h3>
      {!lista && !fallaLista && <p role="status">Cargando…</p>}
      {fallaLista && !lista && (
        <>
          <p role="alert">No pudimos cargar las observaciones anteriores.</p>
          <button type="button" className="boton secundario" onClick={() => { setFallaLista(false); setIntento((n) => n + 1) }}>Volver a cargar</button>
        </>
      )}
      {lista?.length === 0 && <p>Todavía no hay observaciones de {estudiante.alias}.</p>}
      {lista && lista.length > 0 && (
        <ul className="observaciones">
          {lista.map((o) => (
            <li key={o.id}>
              <p className="observacion-fecha"><time dateTime={o.fecha}>{FECHA.format(new Date(o.fecha))}</time>{o.autorId === docenteId && ' · Escrita por ti'}</p>
              <p className="observacion-texto">{o.texto}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
