import { useEffect, useMemo, useRef, useState } from 'react'
import { ErrorApi, MENSAJES, nuevaClave, type ClienteOhana, type CrisisRegistrada, type Efectividad, type EstudiantesAsignados, type NuevaCrisis } from '../../../../Desktop/src/api/cliente.ts'
import { TOQUES, nombreTecnica, type CampoToque } from './catalogo.ts'

type Estudiante = EstudiantesAsignados['estudiantes'][number]
type Seleccion = Partial<Pick<NuevaCrisis, CampoToque>>

type Props = { cliente: ClienteOhana; onVerRecurso: (r: CrisisRegistrada) => void }

/**
 * Registro ABC en tres toques (OH-20). Es opcional: la ayuda nunca depende de esto.
 * No hay campos de texto, ni cámara ni micrófono.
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
  // Una clave por episodio: si se reintenta el mismo registro, el servidor no lo duplica.
  const clave = useRef(nuevaClave())

  useEffect(() => {
    const control = new AbortController()
    cliente.misEstudiantes(control.signal)
      .then((r) => setEstudiantes(r.estudiantes))
      .catch((e) => { if (e instanceof ErrorApi) setErrorLista(e.message) })
    return () => control.abort()
  }, [cliente])

  const completo = useMemo(() => perfilId !== '' && TOQUES.every((t) => seleccion[t.campo]), [perfilId, seleccion])

  async function guardar() {
    if (!completo || enviando) return
    setEnviando(true)
    setError(null)
    try {
      const datos = await cliente.registrarCrisis({ perfilId, ...seleccion } as NuevaCrisis, clave.current)
      setRegistro({ datos, perfilId })
    } catch (e) {
      setError(e instanceof ErrorApi ? (e.tipo === 'sin-permiso'
        ? 'La familia de este estudiante no dio permiso para registrar. La ayuda sigue disponible arriba.'
        : e.message) : MENSAJES.servidor)
    } finally {
      setEnviando(false)
    }
  }

  async function valorar(efectividad: Efectividad) {
    if (!registro) return
    try {
      await cliente.valorar(registro.perfilId, registro.datos.episodioId, efectividad)
      setValorada(efectividad)
    } catch {
      setError('No se pudo guardar la valoración. Es opcional: el registro ya quedó guardado.')
    }
  }

  function nuevo() {
    clave.current = nuevaClave()
    setSeleccion({})
    setRegistro(null)
    setValorada(null)
    setError(null)
  }

  if (registro) {
    return (
      <section className="toques" aria-labelledby="toques-titulo">
        <h2 id="toques-titulo">Registro guardado</h2>
        <p role="status">Quedó como borrador para que el equipo de Inclusión lo revise.</p>
        <p>Sugerencia para este estudiante: <strong>{nombreTecnica(registro.datos.tecnica)}</strong>. {registro.datos.guia}</p>
        <button type="button" className="boton" onClick={() => onVerRecurso(registro.datos)}>Mostrar este video al niño</button>
        <fieldset className="toques-grupo">
          <legend>¿Ayudó? (opcional)</legend>
          <div className="toques-opciones">
            {(['SI', 'PARCIAL', 'NO'] as const).map((v) => (
              <button key={v} type="button" className="toque" aria-pressed={valorada === v} onClick={() => valorar(v)}>
                {v === 'SI' ? 'Sí' : v === 'PARCIAL' ? 'En parte' : 'No'}
              </button>
            ))}
          </div>
        </fieldset>
        <div role="alert">{error && <p className="login-error"><span>{error}</span></p>}</div>
        <button type="button" className="enlace" onClick={nuevo}>Registrar otro episodio</button>
      </section>
    )
  }

  return (
    <section className="toques" aria-labelledby="toques-titulo">
      <h2 id="toques-titulo">Registrar en tres toques (opcional)</h2>
      <p>Solo si puedes. Sin escribir y sin cámara ni micrófono.</p>

      {errorLista && <p className="login-error"><span>{errorLista}</span></p>}
      {estudiantes && estudiantes.length === 0 && <p>No tienes estudiantes asignados todavía.</p>}
      {estudiantes && estudiantes.length > 0 && (
        <fieldset className="toques-grupo">
          <legend>¿Con quién?</legend>
          <div className="toques-opciones">
            {estudiantes.map((e) => (
              <button key={e.id} type="button" className="toque" aria-pressed={perfilId === e.id} onClick={() => setPerfilId(e.id)}>
                {e.alias}<small>{e.cursoNombre}</small>
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {TOQUES.map((t, i) => (
        <fieldset key={t.campo} className="toques-grupo">
          <legend><span className="toques-numero">{i + 1}</span>{t.pregunta}</legend>
          <div className="toques-opciones">
            {t.opciones.map((o) => (
              <button key={o.valor} type="button" className="toque" aria-pressed={seleccion[t.campo] === o.valor}
                onClick={() => setSeleccion((s) => ({ ...s, [t.campo]: o.valor }))}>
                {o.texto}
              </button>
            ))}
          </div>
        </fieldset>
      ))}

      <div role="alert">{error && <p className="login-error"><span>{error}</span></p>}</div>
      <button type="button" className="boton" aria-disabled={!completo || enviando} onClick={guardar}>
        {enviando ? 'Guardando…' : error ? 'Reintentar' : 'Guardar registro'}
      </button>
      {!completo && <p className="toques-ayuda">Elige un estudiante y una opción en cada pregunta.</p>}
    </section>
  )
}
