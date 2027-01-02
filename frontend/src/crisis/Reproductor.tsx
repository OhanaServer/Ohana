import { useEffect, useRef, useState } from 'react'
import type { Recurso } from '../api/cliente'
import { nombreTecnica } from './catalogo'

type Props = { recurso: Recurso; onSalir: () => void }

/**
 * Reproductor para el niño (OH-20). Pantalla limpia, sin textos para el adulto.
 * Empieza sin sonido; el adulto decide si lo activa. Controles grandes: pausa, sonido y salida.
 * No usa cámara ni micrófono.
 */
export function Reproductor({ recurso, onSalir }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const salida = useRef<HTMLButtonElement>(null)
  const [pausado, setPausado] = useState(true)
  const [volumen, setVolumen] = useState(0.6)
  const [silencio, setSilencio] = useState(true)
  const [falla, setFalla] = useState(false)

  useEffect(() => {
    // Al cerrar, el foco vuelve al botón que abrió el video.
    const previo = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const d = dialogo.current
    d?.showModal()
    const v = video.current
    if (v) {
      v.muted = true
      v.volume = 0.6
      v.play().catch(() => setPausado(true))
    }
    return () => {
      d?.close()
      previo?.focus()
    }
  }, [])

  // Si el video falla, sus controles desaparecen. Solo si uno de ellos tenía el foco, pasa a Salir.
  useEffect(() => {
    if (falla && (document.activeElement === document.body || document.activeElement === dialogo.current)) salida.current?.focus()
  }, [falla])

  function alternar() {
    const v = video.current
    if (!v) return
    if (v.paused) void v.play().catch(() => {})
    else v.pause()
  }

  function alternarSonido() {
    const nuevo = !silencio
    setSilencio(nuevo)
    if (video.current) video.current.muted = nuevo
  }

  function cambiarVolumen(cambio: number) {
    const nuevo = Math.round(Math.min(1, Math.max(0, volumen + cambio)) * 10) / 10
    setVolumen(nuevo)
    const v = video.current
    if (!v) return
    v.volume = nuevo
    // Subir el volumen activa el sonido; bajarlo a 0 lo silencia.
    if (cambio > 0 && silencio) { v.muted = false; setSilencio(false) }
    if (nuevo === 0) { v.muted = true; setSilencio(true) }
  }

  return (
    <dialog ref={dialogo} className="reproductor" aria-label={`Video: ${nombreTecnica(recurso.tecnica)}`}
      onCancel={(e) => { e.preventDefault(); onSalir() }}>
      {falla ? (
        <p role="alert" className="reproductor-falla">
          No se pudo abrir este video. Sal y sigue la guía para el adulto.
        </p>
      ) : (
        <video ref={video} src={recurso.video} playsInline loop muted preload="auto"
          onPlay={() => setPausado(false)} onPause={() => setPausado(true)} onError={() => setFalla(true)} />
      )}
      <div className="reproductor-controles">
        {!falla && (
          <>
            <button type="button" className="boton" onClick={alternar}>{pausado ? 'Seguir' : 'Pausar'}</button>
            <button type="button" className="boton secundario" onClick={alternarSonido} aria-pressed={!silencio}>
              {silencio ? 'Activar sonido' : 'Quitar sonido'}
            </button>
            <button type="button" className="boton secundario" onClick={() => cambiarVolumen(-0.2)} aria-label="Bajar volumen" aria-disabled={volumen <= 0}>Vol −</button>
            <span role="status" className="reproductor-volumen">{silencio ? 'Sin sonido' : `Volumen ${Math.round(volumen * 100)} %`}</span>
            <button type="button" className="boton secundario" onClick={() => cambiarVolumen(0.2)} aria-label="Subir volumen" aria-disabled={volumen >= 1}>Vol +</button>
          </>
        )}
        <button ref={salida} type="button" className="boton secundario" onClick={onSalir}>Salir del video</button>
      </div>
    </dialog>
  )
}
