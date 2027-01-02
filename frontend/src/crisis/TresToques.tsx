import { useEffect, useRef, useState } from 'react'
import { ErrorApi, nuevaClave, type ClienteOhana, type CrisisRegistrada, type Efectividad, type EstudiantesAsignados, type NuevaCrisis, type SeleccionAbc } from '../api/cliente'
import { SEGUNDOS_VOZ } from '../docente/pcm'
import { useDictado, type EstadoDictado } from '../docente/useDictado'
import { TOQUES, nombreTecnica, type CampoToque } from './catalogo'
import { useFocoSeguro } from './useFocoSeguro'

type Estudiante = EstudiantesAsignados['estudiantes'][number]
type Seleccion = Partial<Pick<NuevaCrisis, CampoToque>>

/** Lo que se le dice al docente cuando algo falla, y si sirve volver a intentar. */
type Fallo = { texto: string; reintentar: boolean }

type Props = { cliente: ClienteOhana; viendoVideo: boolean; onVerRecurso: (r: CrisisRegistrada) => void }

const VALORACIONES: { valor: Efectividad; texto: string }[] = [
  { valor: 'SI', texto: 'Sí' },
  { valor: 'PARCIAL', texto: 'En parte' },
  { valor: 'NO', texto: 'No' },
]

const AVISOS_VOZ: Partial<Record<EstadoDictado, string>> = {
  pidiendo: 'Esperando el permiso del micrófono…',
  escuchando: `Escuchando. Tienes hasta ${SEGUNDOS_VOZ} segundos.`,
  procesando: 'Entendiendo lo que dijiste…',
  listo: 'Esto entendimos. Revisa las tres respuestas, corrige la que haga falta y guarda.',
  cancelado: 'Voz cancelada. No se registró nada. Sigue con los tres toques.',
  denegado: 'No se dio permiso al micrófono. Sigue con los tres toques.',
  'sin-microfono': 'No hay un micrófono disponible. Sigue con los tres toques.',
  'no-entendido': 'No se entendió. Prueba otra vez o sigue con los tres toques.',
  'no-disponible': 'La voz no está disponible ahora. Sigue con los tres toques.',
}

const completa = (perfilId: string, s: Seleccion) => perfilId !== '' && TOQUES.every((t) => s[t.campo])

/** Fallos pasajeros: la misma petición puede funcionar en un momento. */
const pasajero = (e: unknown) => !(e instanceof ErrorApi) || e.tipo === 'sin-conexion' || e.tipo === 'servidor'

function falloLista(e: unknown): Fallo {
  if (e instanceof ErrorApi && e.tipo === 'sin-permiso') {
    return { texto: 'No tienes permiso para registrar. La ayuda sigue disponible arriba.', reintentar: false }
  }
  const causa = e instanceof ErrorApi && e.tipo === 'sin-conexion' ? 'No hay conexión. ' : ''
  return { texto: `${causa}No pudimos cargar tus estudiantes. La ayuda sigue disponible arriba.`, reintentar: pasajero(e) }
}

/**
 * Siempre dice si el registro se guardó, no se guardó o no se pudo confirmar.
 * `incierto`: un intento anterior de este episodio quedó sin respuesta y pudo guardarse. Un rechazo
 * posterior no lo descarta, así que nunca se afirma que no se guardó.
 */
function falloRegistro(e: unknown, incierto: boolean): Fallo {
  if (pasajero(e)) {
    const causa = e instanceof ErrorApi && e.tipo === 'sin-conexion' ? 'No hay conexión. ' : ''
    return { texto: `${causa}No pudimos confirmar si el registro se guardó. Puedes reintentar: no se duplica.`, reintentar: true }
  }
  const tipo = (e as ErrorApi).tipo
  if (tipo === 'sin-permiso' && incierto) {
    return { texto: 'No pudimos confirmar si el registro se guardó. Ya no tienes permiso para continuar. La ayuda sigue disponible arriba.', reintentar: false }
  }
  if (tipo === 'sin-permiso') {
    return { texto: 'El registro no se guardó: la familia de este estudiante no dio permiso para registrar. La ayuda sigue disponible arriba.', reintentar: false }
  }
  if (tipo === 'conflicto') {
    return { texto: 'Este episodio ya estaba registrado con otros datos, así que no se guardó de nuevo.', reintentar: false }
  }
  if (incierto) {
    return { texto: 'No pudimos confirmar si el registro se guardó. Si empiezas de nuevo, podría quedar repetido.', reintentar: false }
  }
  return { texto: 'El registro no se guardó. Puedes empezar de nuevo.', reintentar: false }
}

/** `incierto`: un cierre anterior quedó sin respuesta y pudo llegar. */
function falloCierre(e: unknown, incierto: boolean): Fallo {
  if (pasajero(e)) return { texto: 'No pudimos confirmar el cierre. El registro ya quedó guardado. Puedes reintentar: no se duplica.', reintentar: true }
  if ((e as ErrorApi).tipo === 'conflicto') return { texto: 'Este episodio ya estaba cerrado con otra valoración, así que no se cambió.', reintentar: false }
  return { texto: `${incierto ? 'No pudimos confirmar el cierre' : 'El episodio no se cerró'}. El registro ya quedó guardado.`, reintentar: false }
}

/**
 * Registro ABC en tres toques (OH-20). Es opcional: la ayuda nunca depende de esto.
 * Con toques se guarda solo al completar la tercera respuesta. No hay campos de texto ni cámara.
 *
 * Por voz (OH-18): las respuestas se marcan en los mismos botones y se guardan solo cuando el adulto
 * las confirma. Los tres toques están siempre a la vista: tocar una respuesta cancela la voz.
 *
 * Estados accesibles (OH-26): el mensaje de estado y el de error viven siempre en el mismo lugar de la
 * página, para que el lector de pantalla los anuncie al cambiar el texto sin mover el foco.
 */
export function TresToques({ cliente, viendoVideo, onVerRecurso }: Props) {
  const [estudiantes, setEstudiantes] = useState<Estudiante[] | null>(null)
  const [cargando, setCargando] = useState(true)
  const [intentoLista, setIntentoLista] = useState(0)
  const [errorLista, setErrorLista] = useState<Fallo | null>(null)
  const [perfilId, setPerfilId] = useState('')
  const [seleccion, setSeleccion] = useState<Seleccion>({})
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<Fallo | null>(null)
  const [registro, setRegistro] = useState<{ datos: CrisisRegistrada; perfilId: string } | null>(null)
  // null es cerrar sin valorar; undefined, que todavía no se cierra.
  const [cierre, setCierre] = useState<Efectividad | null | undefined>(undefined)
  const [cerrado, setCerrado] = useState(false)
  const [cerrando, setCerrando] = useState(false)
  // Respuestas que vinieron de la voz: no se guardan solas, el adulto las revisa y confirma.
  const [porVoz, setPorVoz] = useState(false)
  // Una clave por episodio: si se reintenta el mismo registro, el servidor no lo duplica.
  const clave = useRef(nuevaClave())
  // Episodio vigente. Una respuesta que llega tarde de otro episodio no se muestra.
  const episodio = useRef(0)
  // Se marca al instante, sin esperar a que React pinte: dos pulsaciones seguidas son una sola solicitud.
  const ocupado = useRef(false)
  // Algún intento de este episodio quedó sin respuesta: el servidor pudo haberlo guardado.
  const incierto = useRef(false)
  const { destino, zona } = useFocoSeguro<HTMLHeadingElement>()

  const dictado = useDictado<SeleccionAbc>({
    transcribir: (pcm, senal) => cliente.dictarAbc(perfilId, pcm, senal),
    alResultado: (abc) => { setSeleccion(abc); setPorVoz(true) },
    alError: (e) => {
      if (!(e instanceof ErrorApi) || (e.tipo !== 'sin-permiso' && e.tipo !== 'sin-sesion')) return false
      if (e.tipo === 'sin-permiso') setError(falloRegistro(e, false))
      return true
    },
  })
  const { cancelar: cancelarVoz } = dictado
  const escuchando = dictado.estado === 'escuchando'
  const vozEnCurso = escuchando || dictado.estado === 'pidiendo' || dictado.estado === 'procesando'

  // El micrófono no queda abierto mientras el niño mira el video.
  useEffect(() => { if (viendoVideo && vozEnCurso) cancelarVoz() }, [viendoVideo, vozEnCurso, cancelarVoz])

  useEffect(() => {
    const control = new AbortController()
    cliente.misEstudiantes(control.signal)
      .then((r) => {
        if (control.signal.aborted) return
        setEstudiantes(r.estudiantes)
        setErrorLista(null)
        setCargando(false)
      })
      .catch((e) => {
        if (control.signal.aborted) return
        setErrorLista(falloLista(e))
        setCargando(false)
      })
    return () => control.abort()
  }, [cliente, intentoLista])

  function reintentarLista() {
    if (cargando) return
    setCargando(true)
    setIntentoLista((n) => n + 1)
  }

  /** Empieza un episodio limpio: nada del anterior queda a la vista. */
  function reiniciar() {
    episodio.current += 1
    ocupado.current = false
    incierto.current = false
    clave.current = nuevaClave()
    setSeleccion({})
    setRegistro(null)
    setCierre(undefined)
    setCerrado(false)
    setCerrando(false)
    setPorVoz(false)
    cancelarVoz('apagado')
    setEnviando(false)
    setError(null)
  }

  async function guardar(perfil: string, s: Seleccion) {
    if (ocupado.current) return
    ocupado.current = true
    const mio = episodio.current
    // El error anterior se oculta, pero no se borra: así Reintentar sigue en su sitio y conserva el foco.
    setEnviando(true)
    try {
      const datos = await cliente.registrarCrisis({ perfilId: perfil, ...s } as NuevaCrisis, clave.current)
      if (mio !== episodio.current) return
      setRegistro({ datos, perfilId: perfil })
      setError(null)
    } catch (e) {
      if (mio !== episodio.current) return
      if (pasajero(e) || (e instanceof ErrorApi && e.intentoPrevioIncierto)) incierto.current = true
      setError(falloRegistro(e, incierto.current))
    } finally {
      if (mio === episodio.current) {
        ocupado.current = false
        setEnviando(false)
      }
    }
  }

  function elegirEstudiante(id: string) {
    if (ocupado.current || id === perfilId) return
    // Otro estudiante es otro episodio: no se arrastran respuestas ni errores.
    reiniciar()
    setPerfilId(id)
  }

  function elegir(campo: CampoToque, valor: string) {
    if (ocupado.current || error) return
    if (vozEnCurso) cancelarVoz('apagado')
    const nueva = { ...seleccion, [campo]: valor }
    setSeleccion(nueva)
    // Al completar la tercera respuesta se guarda solo: no hace falta un cuarto toque.
    // Si vino de la voz, tocar solo corrige: se guarda al confirmar.
    if (!porVoz && completa(perfilId, nueva)) void guardar(perfilId, nueva)
  }

  async function cerrar(valor: Efectividad | null) {
    if (!registro || ocupado.current || cerrado) return
    // Si un cierre quedó sin confirmar, solo se repite el mismo: el servidor no acepta cambiarlo.
    if (cierre !== undefined && cierre !== valor) return
    ocupado.current = true
    const mio = episodio.current
    const previo = cierre !== undefined
    setCierre(valor)
    setCerrando(true)
    try {
      await cliente.cerrar(registro.perfilId, registro.datos.episodioId, valor)
      if (mio !== episodio.current) return
      setCerrado(true)
      setError(null)
    } catch (e) {
      if (mio === episodio.current) setError(falloCierre(e, previo))
    } finally {
      if (mio === episodio.current) {
        ocupado.current = false
        setCerrando(false)
      }
    }
  }

  const espera = cargando || enviando || cerrando
  const fallo = errorLista ?? error

  function textoEstado() {
    if (cerrando) return 'Cerrando el episodio…'
    if (cerrado) return cierre ? 'Gracias, la valoración quedó guardada. El episodio está cerrado.' : 'El episodio está cerrado, sin valoración.'
    if (registro) return 'El registro quedó guardado.'
    if (enviando) return 'Guardando el registro…'
    if (cargando) return 'Cargando tus estudiantes…'
    if (fallo) return ''
    if (estudiantes?.length === 0) return 'Todavía no tienes estudiantes asignados. Pídelo al equipo de Inclusión.'
    return perfilId === '' ? 'Primero elige al estudiante.' : ''
  }

  return (
    <section className="toques" aria-labelledby="toques-titulo" {...zona}>
      <h2 id="toques-titulo" ref={destino} tabIndex={-1}>{cerrado ? 'Episodio cerrado' : registro ? 'Registro guardado' : 'Registrar en tres toques (opcional)'}</h2>

      {registro ? (
        <>
          <p>Sugerencia para este estudiante: <strong>{nombreTecnica(registro.datos.tecnica)}</strong>. {registro.datos.guia}</p>
          <button type="button" className="boton" onClick={() => onVerRecurso(registro.datos)}>Mostrar este video al niño</button>
          <fieldset className="toques-grupo">
            <legend>¿Ayudó? Tu respuesta cierra el episodio</legend>
            <div className="toques-opciones">
              {/* aria-disabled y no disabled: un botón desactivado pierde el foco. */}
              {VALORACIONES.map((v) => (
                <button key={v.valor} type="button" className="toque" aria-pressed={cierre === v.valor}
                  aria-disabled={cerrando || cierre !== undefined} onClick={() => cerrar(v.valor)}>
                  {v.texto}
                </button>
              ))}
            </div>
          </fieldset>
        </>
      ) : (
        <>
          <p>Solo si puedes, sin escribir. Se guarda solo al tocar la tercera respuesta.</p>
          {estudiantes && estudiantes.length > 0 && (
            <fieldset className="toques-grupo">
              <legend>¿Con quién?</legend>
              <div className="toques-opciones">
                {estudiantes.map((e) => (
                  <button key={e.id} type="button" className="toque" aria-pressed={perfilId === e.id} aria-disabled={enviando}
                    onClick={() => elegirEstudiante(e.id)}>
                    {e.alias}<small>{e.cursoNombre}</small>
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          {perfilId !== '' && (
            <div className="toques-voz" role="group" aria-labelledby="voz-titulo">
              <h3 id="voz-titulo">¿Prefieres decirlo?</h3>
              <p>Aléjate un poco del niño y di las tres respuestas, en orden. Por ejemplo: «ruido, llanto, pausa». No se guarda el audio.</p>
              <details>
                <summary>Ver las palabras que reconoce</summary>
                <ol>{TOQUES.map((t) => <li key={t.campo}>{t.pregunta} {t.opciones.map((o) => `«${o.voz}»`).join(', ')}</li>)}</ol>
              </details>
              <div className="toques-acciones">
                <button type="button" className="boton secundario" aria-disabled={enviando || error !== null || (vozEnCurso && !escuchando)}
                  onClick={() => { if (escuchando) dictado.terminar(); else if (!vozEnCurso && !ocupado.current && !error) void dictado.iniciar('abc') }}>
                  {escuchando ? 'Terminar de hablar' : 'Usar mi voz'}
                </button>
                {/* Se queda en su sitio al acabar: si desapareciera, quien usa teclado perdería el foco. */}
                {dictado.estado !== 'apagado' && (
                  <button type="button" className="boton secundario" aria-disabled={!vozEnCurso} onClick={() => { if (vozEnCurso) cancelarVoz() }}>Cancelar voz</button>
                )}
              </div>
              <p role="status">{AVISOS_VOZ[dictado.estado]}</p>
            </div>
          )}
          {perfilId !== '' && TOQUES.map((t, i) => (
            <fieldset key={t.campo} className="toques-grupo">
              <legend><span className="toques-numero">{i + 1}</span>{t.pregunta}</legend>
              <div className="toques-opciones">
                {t.opciones.map((o) => (
                  <button key={o.valor} type="button" className="toque" aria-pressed={seleccion[t.campo] === o.valor}
                    aria-disabled={enviando || error !== null} onClick={() => elegir(t.campo, o.valor)}>
                    {o.texto}
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
          {porVoz && !error && (
            <button type="button" className="boton" aria-disabled={enviando || vozEnCurso}
              onClick={() => { if (!vozEnCurso && completa(perfilId, seleccion)) void guardar(perfilId, seleccion) }}>
              Confirmar y guardar
            </button>
          )}
        </>
      )}

      <p role="status" className="toques-ayuda">{textoEstado()}</p>
      {/* Mientras se reintenta, el error no se ve ni se lee, pero guarda su espacio: Reintentar no se mueve. */}
      <div role="alert">{fallo && <p className={espera ? 'login-error toques-en-espera' : 'login-error'}><span>{fallo.texto}</span></p>}</div>

      {registro
        ? (
          <div className="toques-acciones">
            {error?.reintentar && cierre !== undefined && (
              <button type="button" className="boton" aria-disabled={espera} onClick={() => cerrar(cierre)}>Reintentar</button>
            )}
            {cerrado || error
              ? !cerrando && <button key="otro" type="button" className="boton secundario" onClick={reiniciar}>Registrar otro episodio</button>
              : <button key="cerrar" type="button" className="boton secundario" aria-disabled={cerrando} onClick={() => cerrar(null)}>Cerrar sin valorar</button>}
          </div>
        )
        : fallo && (
          <div className="toques-acciones">
            {/* Reintentar usa la misma clave: si el primer intento sí llegó, no se duplica. */}
            {fallo.reintentar && (
              <button type="button" className="boton" aria-disabled={espera}
                onClick={() => { if (errorLista) reintentarLista(); else void guardar(perfilId, seleccion) }}>
                Reintentar
              </button>
            )}
            {error && !enviando && <button type="button" className="boton secundario" onClick={reiniciar}>Empezar de nuevo</button>}
          </div>
        )}
    </section>
  )
}
