import { useEffect, useRef, useState } from 'react'
import { ErrorApi, nuevaClave, type ClienteOhana, type CrisisRegistrada, type Efectividad, type EstudiantesAsignados, type NuevaCrisis } from '../api/cliente'
import { TOQUES, nombreTecnica, type CampoToque } from './catalogo'
import { useFocoSeguro } from './useFocoSeguro'

type Estudiante = EstudiantesAsignados['estudiantes'][number]
type Seleccion = Partial<Pick<NuevaCrisis, CampoToque>>

/** Lo que se le dice al docente cuando algo falla, y si sirve volver a intentar. */
type Fallo = { texto: string; reintentar: boolean }

type Props = { cliente: ClienteOhana; onVerRecurso: (r: CrisisRegistrada) => void }

const VALORACIONES: { valor: Efectividad; texto: string }[] = [
  { valor: 'SI', texto: 'Sí' },
  { valor: 'PARCIAL', texto: 'En parte' },
  { valor: 'NO', texto: 'No' },
]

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

/**
 * Registro ABC en tres toques (OH-20). Es opcional: la ayuda nunca depende de esto.
 * Se guarda solo al completar la tercera respuesta. No hay campos de texto, ni cámara ni micrófono.
 *
 * Estados accesibles (OH-26): el mensaje de estado y el de error viven siempre en el mismo lugar de la
 * página, para que el lector de pantalla los anuncie al cambiar el texto sin mover el foco.
 */
export function TresToques({ cliente, onVerRecurso }: Props) {
  const [estudiantes, setEstudiantes] = useState<Estudiante[] | null>(null)
  const [cargando, setCargando] = useState(true)
  const [intentoLista, setIntentoLista] = useState(0)
  const [errorLista, setErrorLista] = useState<Fallo | null>(null)
  const [perfilId, setPerfilId] = useState('')
  const [seleccion, setSeleccion] = useState<Seleccion>({})
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<Fallo | null>(null)
  const [registro, setRegistro] = useState<{ datos: CrisisRegistrada; perfilId: string } | null>(null)
  const [valorada, setValorada] = useState<Efectividad | null>(null)
  const [valorando, setValorando] = useState(false)
  // Una clave por episodio: si se reintenta el mismo registro, el servidor no lo duplica.
  const clave = useRef(nuevaClave())
  // Episodio vigente. Una respuesta que llega tarde de otro episodio no se muestra.
  const episodio = useRef(0)
  // Se marca al instante, sin esperar a que React pinte: dos pulsaciones seguidas son una sola solicitud.
  const ocupado = useRef(false)
  // Algún intento de este episodio quedó sin respuesta: el servidor pudo haberlo guardado.
  const incierto = useRef(false)
  const { destino, zona } = useFocoSeguro<HTMLHeadingElement>()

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
    setValorada(null)
    setValorando(false)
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
    const nueva = { ...seleccion, [campo]: valor }
    setSeleccion(nueva)
    // Al completar la tercera respuesta se guarda solo: no hace falta un cuarto toque.
    if (completa(perfilId, nueva)) void guardar(perfilId, nueva)
  }

  async function valorar(efectividad: Efectividad) {
    if (!registro || ocupado.current || valorada !== null) return
    ocupado.current = true
    const mio = episodio.current
    setValorando(true)
    setError(null)
    try {
      await cliente.valorar(registro.perfilId, registro.datos.episodioId, efectividad)
      if (mio === episodio.current) setValorada(efectividad)
    } catch {
      if (mio === episodio.current) setError({ texto: 'No pudimos confirmar la valoración. Es opcional: el registro ya quedó guardado.', reintentar: false })
    } finally {
      if (mio === episodio.current) {
        ocupado.current = false
        setValorando(false)
      }
    }
  }

  const espera = cargando || enviando || valorando
  const fallo = errorLista ?? error

  function textoEstado() {
    if (valorando) return 'Guardando la valoración…'
    if (valorada) return 'Gracias, la valoración quedó guardada. El episodio está cerrado.'
    if (registro) return 'El registro quedó guardado.'
    if (enviando) return 'Guardando el registro…'
    if (cargando) return 'Cargando tus estudiantes…'
    if (fallo) return ''
    if (estudiantes?.length === 0) return 'Todavía no tienes estudiantes asignados. Pídelo al equipo de Inclusión.'
    return perfilId === '' ? 'Primero elige al estudiante.' : ''
  }

  return (
    <section className="toques" aria-labelledby="toques-titulo" {...zona}>
      <h2 id="toques-titulo" ref={destino} tabIndex={-1}>{registro ? 'Registro guardado' : 'Registrar en tres toques (opcional)'}</h2>

      {registro ? (
        <>
          <p>Sugerencia para este estudiante: <strong>{nombreTecnica(registro.datos.tecnica)}</strong>. {registro.datos.guia}</p>
          <button type="button" className="boton" onClick={() => onVerRecurso(registro.datos)}>Mostrar este video al niño</button>
          <fieldset className="toques-grupo">
            <legend>¿Ayudó? (opcional, puedes saltarlo)</legend>
            <div className="toques-opciones">
              {/* aria-disabled y no disabled: un botón desactivado pierde el foco. */}
              {VALORACIONES.map((v) => (
                <button key={v.valor} type="button" className="toque" aria-pressed={valorada === v.valor}
                  aria-disabled={valorando || valorada !== null} onClick={() => valorar(v.valor)}>
                  {v.texto}
                </button>
              ))}
            </div>
          </fieldset>
        </>
      ) : (
        <>
          <p>Solo si puedes. Sin escribir y sin cámara ni micrófono. Se guarda solo al elegir la tercera respuesta.</p>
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
        </>
      )}

      <p role="status" className="toques-ayuda">{textoEstado()}</p>
      {/* Mientras se reintenta, el error no se ve ni se lee, pero guarda su espacio: Reintentar no se mueve. */}
      <div role="alert">{fallo && <p className={espera ? 'login-error toques-en-espera' : 'login-error'}><span>{fallo.texto}</span></p>}</div>

      {registro
        ? <button type="button" className="boton secundario" onClick={reiniciar}>Terminar y registrar otro episodio</button>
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
