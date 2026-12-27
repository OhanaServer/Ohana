import { useEffect, useRef, useState } from 'react'
import type { Recurso } from '../../../../Desktop/src/api/cliente.ts'
import { nombreTecnica } from './catalogo.ts'

type Props = { recurso: Recurso; onSalir: () => void }

/**
 * Reproductor para el niño (OH-20). Pantalla limpia, sin textos para el adulto.
 * Controles grandes: pausa, volumen y salida. No usa cámara ni micrófono.
 */
export function Reproductor({ recurso, onSalir }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [pausado, setPausado] = useState(true)
  const [volumen, setVolumen] = useState(0.6)
  const [falla, setFalla] = useState(false)

  useEffect(() => {
    const d = dialogo.current
    d?.showModal()
    const v = video.current
    if (v) {
      v.volume = 0.6
      v.play().catch(() => setPausado(true))
    }
    return () => d?.close()
  }, [])

  function alternar() {
    const v = video.current
    if (!v) return
    if (v.paused) void v.play().catch(() => {})
    else v.pause()
  }

  function cambiarVolumen(cambio: number) {
    const nuevo = Math.round(Math.min(1, Math.max(0, volumen + cambio)) * 10) / 10
    setVolumen(nuevo)
    if (video.current) video.current.volume = nuevo
  }

  return (
    <dialog ref={dialogo} className="reproductor" aria-label={`Video: ${nombreTecnica(recurso.tecnica)}`}
      onCancel={(e) => { e.preventDefault(); onSalir() }}>
      {falla ? (
        <p className="reproductor-falla">
          Este video todavía no está guardado en el dispositivo y no hay conexión. Sigue la guía para el adulto.
        </p>
      ) : (
        <video ref={video} src={recurso.video} playsInline loop preload="auto"
          onPlay={() => setPausado(false)} onPause={() => setPausado(true)} onError={() => setFalla(true)} />
      )}
      <div className="reproductor-controles">
        {!falla && (
          <>
            <button type="button" className="boton" onClick={alternar}>{pausado ? 'Seguir' : 'Pausar'}</button>
            <button type="button" className="boton secundario" onClick={() => cambiarVolumen(-0.2)} aria-label="Bajar volumen" aria-disabled={volumen <= 0}>Vol −</button>
            <span role="status" className="reproductor-volumen">Volumen {Math.round(volumen * 100)} %</span>
            <button type="button" className="boton secundario" onClick={() => cambiarVolumen(0.2)} aria-label="Subir volumen" aria-disabled={volumen >= 1}>Vol +</button>
          </>
        )}
        <button type="button" className="boton secundario" onClick={onSalir}>Salir del video</button>
      </div>
    </dialog>
  )
}
