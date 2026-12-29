import { useEffect, useId, useRef, useState } from 'react'
import { Icono } from '../componentes/Icono'
import { LIMITES, servicio, type FalloServicio } from './servicio'
import { useGrabadora, type Corte, type EstadoGrabadora } from './useGrabadora'

const OTRAS_VIAS = 'Puedes escribir el resumen, elegir un PDF o tomar una foto. Lo que ya elegiste sigue aquí.'
const FALLOS: Partial<Record<EstadoGrabadora, string>> = {
  denegada: `No hay permiso para usar el micrófono. Puedes darlo en los ajustes del navegador. ${OTRAS_VIAS}`,
  'no-disponible': `No encontramos un micrófono para grabar en este equipo. ${OTRAS_VIAS}`,
  error: `No pudimos grabar. Revisa que otra aplicación no esté usando el micrófono. ${OTRAS_VIAS}`,
}
const CORTES: Record<Corte, string> = {
  limite: 'La grabación se detuvo al llegar al máximo.',
  oculta: 'La grabación se detuvo porque saliste de la página.',
  desconectada: 'La grabación se detuvo porque se desconectó el micrófono.',
}

/** Por ejemplo, 75 segundos: "1:15". */
const reloj = (segundos: number) => `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, '0')}`

/** Escuchar la grabación, que solo está en memoria. Sin botón de descarga, para no dejar copias. */
function Audio({ sonido }: { sonido: Blob }) {
  const reproductor = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const direccion = URL.createObjectURL(sonido)
    const elemento = reproductor.current!
    elemento.src = direccion
    return () => {
      elemento.pause()
      elemento.removeAttribute('src')
      URL.revokeObjectURL(direccion)
    }
  }, [sonido])
  return <audio ref={reproductor} controls controlsList="nodownload" onContextMenu={(e) => e.preventDefault()} aria-label="Tu grabación" />
}

type Props = {
  texto: string
  onTexto: (texto: string) => void
  onPendiente: (pendiente: boolean) => void
  /** Revisa el vencimiento antes de enviar el audio. Si la sesión terminó, la cierra. */
  sesionVigente: () => boolean
  onSesionTerminada: () => void
}

/** Resumen del adulto: escrito, o grabado y corregido antes de usarlo. */
export function ResumenVoz({ texto, onTexto, onPendiente, sesionVigente, onSesionTerminada }: Props) {
  const id = useId()
  const { estado, segundos, audio, corte, grabar, detener, borrar } = useGrabadora()
  const [soloMiVoz, setSoloMiVoz] = useState(false)
  const [transcribiendo, setTranscribiendo] = useState(false)
  const [fallo, setFallo] = useState<Exclude<FalloServicio, 'sesion'> | null>(null)
  const [transcripcion, setTranscripcion] = useState<string | null>(null)
  const envio = useRef<AbortController | null>(null)
  const tituloAudio = useRef<HTMLHeadingElement>(null)
  const tituloTexto = useRef<HTMLHeadingElement>(null)
  const botonDetener = useRef<HTMLButtonElement>(null)
  const resumen = useRef<HTMLTextAreaElement>(null)
  const avisar = useRef(onPendiente)
  const grabando = estado === 'grabando'
  const abierta = estado === 'pidiendo' || grabando || audio !== null
  const corrigiendo = transcripcion !== null

  useEffect(() => { avisar.current = onPendiente })
  useEffect(() => avisar.current(abierta), [abierta])
  useEffect(() => () => envio.current?.abort(), [])
  // El foco pasa a lo que acaba de aparecer.
  useEffect(() => { if (grabando) botonDetener.current?.focus() }, [grabando])
  useEffect(() => { if (audio) tituloAudio.current?.focus() }, [audio])
  useEffect(() => { if (corrigiendo) tituloTexto.current?.focus() }, [corrigiendo])

  function empezar() {
    if (!servicio || !soloMiVoz || abierta) return
    setSoloMiVoz(false) // se confirma antes de cada grabación
    setFallo(null)
    void grabar()
  }

  /** Borra el audio y la transcripción. */
  function descartar() {
    envio.current?.abort()
    borrar()
    setTranscribiendo(false)
    setTranscripcion(null)
    setFallo(null)
    resumen.current?.focus()
  }

  async function transcribir() {
    if (!servicio || !audio || transcribiendo || !sesionVigente()) return
    const control = new AbortController()
    envio.current = control
    setFallo(null)
    setTranscribiendo(true)
    const resultado = await servicio.transcribir(audio, control.signal)
    if (control.signal.aborted) return
    setTranscribiendo(false)
    if (resultado === 'sesion') return onSesionTerminada()
    if (typeof resultado === 'string') setFallo(resultado)
    else setTranscripcion(resultado.texto)
  }

  function usarTexto() {
    const corregida = transcripcion?.trim()
    if (!corregida) return
    // Se agrega a lo ya escrito, sin reemplazarlo.
    onTexto(texto.trim() ? `${texto.trim()}\n${corregida}` : corregida)
    descartar()
  }

  return (
    <section className="permiso" aria-labelledby="via-resumen">
      <h2 id="via-resumen">Resumen</h2>
      <div className="campo">
        <label htmlFor={id}>Resumen del informe</label>
        <p id={`${id}-ayuda`}>Escribe lo más útil para apoyar en la escuela. No pongas nombres reales.</p>
        {/* Sin corrector: algunos navegadores envían el texto a otra empresa para revisarlo. */}
        <textarea ref={resumen} id={id} rows={5} value={texto} autoComplete="off" spellCheck={false} aria-describedby={`${id}-ayuda`} onChange={(e) => onTexto(e.target.value)} />
      </div>

      <h3>O grábalo con tu voz</h3>
      <p>Graba solo tu voz, <strong>nunca la de niñas o niños</strong>. Hasta {LIMITES.audioSegundos / 60} minutos. El audio se borra cuando confirmas el texto.</p>
      {!servicio && <p id={`${id}-sin-voz`}>Transcribir todavía no está disponible, por eso no se puede grabar. Puedes escribir el resumen.</p>}
      {!abierta && (
        <>
          {servicio && (
            <label className="informe-casilla">
              <input type="checkbox" checked={soloMiVoz} onChange={(e) => setSoloMiVoz(e.target.checked)} />
              <span>Estoy sin niñas ni niños cerca y se grabará solo mi voz.</span>
            </label>
          )}
          <button type="button" className="boton secundario" aria-disabled={!servicio || !soloMiVoz} aria-describedby={servicio ? undefined : `${id}-sin-voz`} onClick={empezar}>Grabar</button>
        </>
      )}
      <p role="status">{estado === 'pidiendo' ? 'Esperando el permiso del micrófono…' : grabando ? 'Micrófono encendido.' : transcribiendo ? 'Transcribiendo…' : corte ? CORTES[corte] : ''}</p>
      <div role="alert">
        {FALLOS[estado] && <p className="login-error"><Icono nombre="alerta" /><span>{FALLOS[estado]}</span></p>}
        {fallo && <p className="login-error"><Icono nombre="alerta" /><span>{fallo === 'sinRed' ? 'No hay conexión y el audio no se envió.' : 'No pudimos transcribir el audio.'} Puedes volver a intentarlo o escribir el resumen.</span></p>}
      </div>

      {grabando && (
        <div className="grabando" role="group" aria-label="Grabación en curso">
          <p><strong>Grabando tu voz</strong> <span className="grabando-tiempo">{reloj(segundos)} de {reloj(LIMITES.audioSegundos)}</span></p>
          <button ref={botonDetener} type="button" className="boton secundario" onClick={() => detener()}>Detener</button>
        </div>
      )}

      {audio && (
        <div className="confirmar">
          <h3 ref={tituloAudio} tabIndex={-1}>Escucha tu grabación</h3>
          <p>Si se oye a una niña o un niño, descártala.</p>
          <Audio sonido={audio} />
          {!corrigiendo && (
            <div className="decisiones">
              <button type="button" className="boton secundario" aria-disabled={transcribiendo} onClick={() => void transcribir()}>{transcribiendo ? 'Transcribiendo…' : 'Transcribir'}</button>
              <button type="button" className="boton secundario" onClick={descartar}>Descartar audio</button>
            </div>
          )}
        </div>
      )}

      {corrigiendo && (
        <div className="confirmar">
          <h3 ref={tituloTexto} id={`${id}-corregir`} tabIndex={-1}>Corrige la transcripción</h3>
          <p id={`${id}-ejemplo`}>En el modo de prueba este texto es un ejemplo. Tu audio no se envió ni se transcribió.</p>
          <textarea rows={5} value={transcripcion} autoComplete="off" spellCheck={false} aria-labelledby={`${id}-corregir`} aria-describedby={`${id}-ejemplo`} onChange={(e) => setTranscripcion(e.target.value)} />
          <div className="decisiones">
            <button type="button" className="boton secundario" aria-disabled={!transcripcion.trim()} onClick={usarTexto}>Usar este texto y borrar el audio</button>
            <button type="button" className="boton secundario" onClick={descartar}>Descartar audio y texto</button>
          </div>
        </div>
      )}
    </section>
  )
}
