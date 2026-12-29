import { useCallback, useEffect, useRef, useState } from 'react'
import { LIMITES } from './servicio'

export type EstadoGrabadora = 'apagada' | 'pidiendo' | 'grabando' | 'denegada' | 'no-disponible' | 'error'
/** Por qué paró la grabación sin que la persona pulsara "Detener". */
export type Corte = 'limite' | 'oculta' | 'desconectada'

/** Safari graba en mp4 y los demás en webm. */
const FORMATOS = ['audio/webm;codecs=opus', 'audio/mp4']

/** Lo que se va adquiriendo al grabar, para poder soltarlo en cualquier momento. */
type Recursos = { flujo?: MediaStream; grabadora?: MediaRecorder; intervalo?: number; partes: Blob[] }

function soltar(r: Recursos) {
  clearInterval(r.intervalo)
  r.flujo?.getTracks().forEach((pista) => pista.stop())
  r.partes = []
}

/**
 * Grabadora de la voz del adulto (OH-41).
 *
 * Privacidad: el audio queda en memoria, no se escribe en el equipo y no usa el
 * reconocimiento de voz del navegador, que puede enviarlo a otra empresa.
 */
export function useGrabadora() {
  const [estado, setEstado] = useState<EstadoGrabadora>('apagada')
  const [segundos, setSegundos] = useState(0)
  const [audio, setAudio] = useState<Blob | null>(null)
  const [corte, setCorte] = useState<Corte | null>(null)
  const recursos = useRef<Recursos | null>(null)

  /** Apaga el micrófono y borra lo grabado. Se puede llamar varias veces. */
  const borrar = useCallback((nuevo: EstadoGrabadora = 'apagada') => {
    const r = recursos.current
    recursos.current = null // desde aquí, lo que llegue tarde de la grabadora ya no cuenta
    if (r) {
      soltar(r)
      if (r.grabadora && r.grabadora.state !== 'inactive') r.grabadora.stop()
    }
    setAudio(null)
    setSegundos(0)
    setCorte(null)
    setEstado(nuevo)
  }, [])

  /** Termina la grabación y conserva el audio para escucharlo. */
  const detener = useCallback((motivo: Corte | null = null) => {
    const grabadora = recursos.current?.grabadora
    if (!grabadora || grabadora.state === 'inactive') return
    setCorte(motivo)
    grabadora.stop()
  }, [])

  const grabar = useCallback(async () => {
    borrar()
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return setEstado('no-disponible')
    const r: Recursos = { partes: [] }
    recursos.current = r
    const vigente = () => recursos.current === r
    setEstado('pidiendo')
    try {
      r.flujo = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      if (!vigente()) return soltar(r)
      const mimeType = FORMATOS.find((f) => MediaRecorder.isTypeSupported(f))
      const grabadora = new MediaRecorder(r.flujo, mimeType ? { mimeType } : undefined)
      r.grabadora = grabadora
      grabadora.ondataavailable = ({ data }) => { if (vigente() && data.size > 0) r.partes.push(data) }
      grabadora.onerror = () => { if (vigente()) borrar('error') }
      // También llega aquí si el micrófono se desconecta: se conserva lo grabado hasta ese momento.
      grabadora.onstop = () => {
        if (!vigente()) return
        const nuevo = new Blob(r.partes, { type: grabadora.mimeType })
        recursos.current = null
        soltar(r)
        if (nuevo.size === 0) return borrar('error')
        setAudio(nuevo)
        setEstado('apagada')
      }
      r.flujo.getAudioTracks().forEach((pista) => pista.addEventListener('ended', () => { if (vigente()) detener('desconectada') }))
      grabadora.start()
      const inicio = Date.now()
      r.intervalo = window.setInterval(() => {
        const van = Math.floor((Date.now() - inicio) / 1000)
        setSegundos(Math.min(van, LIMITES.audioSegundos))
        if (van >= LIMITES.audioSegundos) detener('limite')
      }, 250)
      setEstado('grabando')
    } catch (e) {
      if (!vigente()) return soltar(r)
      const nombre = e instanceof DOMException ? e.name : ''
      borrar(nombre === 'NotAllowedError' || nombre === 'SecurityError' ? 'denegada' : nombre === 'NotFoundError' ? 'no-disponible' : 'error')
    }
  }, [borrar, detener])

  useEffect(() => {
    const ocultar = () => { if (document.hidden) detener('oculta') }
    document.addEventListener('visibilitychange', ocultar)
    return () => {
      document.removeEventListener('visibilitychange', ocultar)
      borrar()
    }
  }, [borrar, detener])

  return { estado, segundos, audio, corte, grabar, detener, borrar }
}
