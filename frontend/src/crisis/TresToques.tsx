import { useEffect, useRef, useState } from 'react'
import { ErrorApi, MENSAJES, nuevaClave, type ClienteOhana, type CrisisRegistrada, type Efectividad, type EstudiantesAsignados, type NuevaCrisis } from '../api/cliente'
import { TOQUES, nombreTecnica, type CampoToque } from './catalogo'

type Estudiante = EstudiantesAsignados['estudiantes'][number]
type Seleccion = Partial<Pick<NuevaCrisis, CampoToque>>

type Props = { cliente: ClienteOhana; onVerRecurso: (r: CrisisRegistrada) => void }

const VALORACIONES: { valor: Efectividad; texto: string }[] = [
  { valor: 'SI', texto: 'Sí' },
  { valor: 'PARCIAL', texto: 'En parte' },
  { valor: 'NO', texto: 'No' },
]

const completa = (perfilId: string, s: Seleccion) => perfilId !== '' && TOQUES.every((t) => s[t.campo])

/**
 * Registro ABC en tres toques (OH-20). Es opcional: la ayuda nunca depende de esto.
 * Se guarda solo al completar la tercera respuesta. No hay campos de texto, ni cámara ni micrófono.
 */
export function TresToques({ cliente, onVerRecurso }: Props) {
  const [estudiantes, setEstudiantes] = useState<Estudiante[] | null>(null)
  const [errorLista, setErrorLista] = useState<string | null>(null)
  const [perfilId, setPerfilId] = useState('')
  const [seleccion, setSeleccion] = useState<Seleccion>({})
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [registro, setRegistro] = useState<{ datos: CrisisRegistrada; perfilId: string } | null>(null)
  const [valorada, setValorada] = useState<Efectividad | null>(null)
  const [valorando, setValorando] = useState(false)
  // Una clave por episodio: si se reintenta el mismo registro, el servidor no lo duplica.
  const clave = useRef(nuevaClave())
  // Episodio vigente. Una respuesta que llega tarde de otro episodio no se muestra.
  const episodio = useRef(0)

  useEffect(() => {
    const control = new AbortController()
    cliente.misEstudiantes(control.signal)
      .then((r) => setEstudiantes(r.estudiantes))
      .catch((e) => { if (e instanceof ErrorApi) setErrorLista(e.message) })
    return () => control.abort()
  }, [cliente])

  /** Empieza un episodio limpio: nada del anterior queda a la vista. */
  function reiniciar() {
    episodio.current += 1
    clave.current = nuevaClave()
    setSeleccion({})
    setRegistro(null)
    setValorada(null)
    setValorando(false)
    setEnviando(false)
    setError(null)
  }

  async function guardar(perfil: string, s: Seleccion) {
    const mio = episodio.current
    setEnviando(true)
    setError(null)
    try {
      const datos = await cliente.registrarCrisis({ perfilId: perfil, ...s } as NuevaCrisis, clave.current)
      if (mio === episodio.current) setRegistro({ datos, perfilId: perfil })
    } catch (e) {
      if (mio !== episodio.current) return
      setError(e instanceof ErrorApi ? (e.tipo === 'sin-permiso'
        ? 'La familia de este estudiante no dio permiso para registrar. La ayuda sigue disponible arriba.'
        : e.message) : MENSAJES.servidor)
    } finally {
      if (mio === episodio.current) setEnviando(false)
    }
  }

  function elegirEstudiante(id: string) {
    if (enviando || id === perfilId) return
    // Otro estudiante es otro episodio: no se arrastran respuestas ni errores.
    reiniciar()
    setPerfilId(id)
  }

  function elegir(campo: CampoToque, valor: string) {
    if (enviando || error) return
    const nueva = { ...seleccion, [campo]: valor }
    setSeleccion(nueva)
    // Al completar la tercera respuesta se guarda solo: no hace falta un cuarto toque.
    if (completa(perfilId, nueva)) void guardar(perfilId, nueva)
  }

  async function valorar(efectividad: Efectividad) {
    if (!registro || valorando || valorada !== null) return
    const mio = episodio.current
    setValorando(true)
    setError(null)
    try {
      await cliente.valorar(registro.perfilId, registro.datos.episodioId, efectividad)
      if (mio === episodio.current) setValorada(efectividad)
    } catch {
      if (mio === episodio.current) setError('No se pudo guardar la valoración. Es opcional: el registro ya quedó guardado.')
    } finally {
      if (mio === episodio.current) setValorando(false)
    }
  }

  if (registro) {
    return (
      <section className="toques" aria-labelledby="toques-titulo">
        <h2 id="toques-titulo">Registro guardado</h2>
        <p role="status">El registro quedó guardado.</p>
        <p>Sugerencia para este estudiante: <strong>{nombreTecnica(registro.datos.tecnica)}</strong>. {registro.datos.guia}</p>
        <button type="button" className="boton" onClick={() => onVerRecurso(registro.datos)}>Mostrar este video al niño</button>
        <fieldset className="toques-grupo">
          <legend>¿Ayudó? (opcional, puedes saltarlo)</legend>
          <div className="toques-opciones">
            {VALORACIONES.map((v) => (
              <button key={v.valor} type="button" className="toque" aria-pressed={valorada === v.valor} disabled={valorando || valorada !== null}
                onClick={() => valorar(v.valor)}>
                {v.texto}
              </button>
            ))}
          </div>
          <p role="status" className="toques-ayuda">
            {valorando ? 'Guardando la valoración…' : valorada ? 'Gracias, la valoración quedó guardada. El episodio está cerrado.' : ''}
          </p>
        </fieldset>
        <div role="alert">{error && <p className="login-error"><span>{error}</span></p>}</div>
        <button type="button" className="boton secundario" onClick={reiniciar}>Terminar y registrar otro episodio</button>
      </section>
    )
  }

  return (
    <section className="toques" aria-labelledby="toques-titulo">
      <h2 id="toques-titulo">Registrar en tres toques (opcional)</h2>
      <p>Solo si puedes. Sin escribir y sin cámara ni micrófono. Se guarda solo al elegir la tercera respuesta.</p>

      {errorLista && <p className="login-error"><span>{errorLista}</span></p>}
      {estudiantes && estudiantes.length === 0 && <p>No tienes estudiantes asignados todavía.</p>}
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

      <p role="status" className="toques-ayuda">
        {enviando ? 'Guardando el registro…' : perfilId === '' ? 'Primero elige al estudiante.' : ''}
      </p>
      <div role="alert">{error && <p className="login-error"><span>{error}</span></p>}</div>
      {error && !enviando && (
        <div className="toques-acciones">
          {/* Reintentar usa la misma clave: si el primer intento sí llegó, no se duplica. */}
          <button type="button" className="boton" onClick={() => guardar(perfilId, seleccion)}>Reintentar</button>
          <button type="button" className="boton secundario" onClick={reiniciar}>Empezar de nuevo</button>
        </div>
      )}
    </section>
  )
}
