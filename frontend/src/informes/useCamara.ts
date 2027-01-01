import { useCallback, useEffect, useRef, useState } from 'react'

/** pausada: estaba encendida y se ocultó la página. interrumpida: se ocultó antes de que llegara a encenderse. */
export type EstadoCamara = 'apagada' | 'pidiendo' | 'encendida' | 'pausada' | 'interrumpida' | 'denegada' | 'no-disponible' | 'error'

const CALIDAD = 0.9

/**
 * Cámara dentro de la página (OH-41).
 *
 * Privacidad: no se abre la app de cámara, que puede guardar una copia en la galería.
 * El video no se graba ni se envía. Solo existe la foto que devuelve tomar(), en memoria.
 */
export function useCamara() {
  const [estado, setEstado] = useState<EstadoCamara>('apagada')
  const [flujo, setFlujo] = useState<MediaStream | null>(null)
  const activo = useRef<MediaStream | null>(null)
  const esperando = useRef(false) // se pidió el permiso y todavía no hay respuesta
  const turno = useRef(0) // cambia al apagar: un permiso que llega tarde ya no enciende nada

  /** Apaga la cámara. Se puede llamar varias veces. */
  const apagar = useCallback((nuevo: EstadoCamara = 'apagada') => {
    turno.current++
    esperando.current = false
    activo.current?.getTracks().forEach((pista) => pista.stop())
    activo.current = null
    setFlujo(null)
    setEstado(nuevo)
  }, [])

  const encender = useCallback(async () => {
    apagar()
    if (!navigator.mediaDevices?.getUserMedia) return setEstado('no-disponible')
    const mio = turno.current
    esperando.current = true
    setEstado('pidiendo')
    try {
      const nuevo = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      })
      if (mio !== turno.current) return nuevo.getTracks().forEach((pista) => pista.stop())
      esperando.current = false
      activo.current = nuevo
      // La cámara puede desconectarse mientras se usa.
      nuevo.getVideoTracks().forEach((pista) => pista.addEventListener('ended', () => {
        if (activo.current === nuevo) apagar('no-disponible')
      }))
      setFlujo(nuevo)
      setEstado('encendida')
    } catch (e) {
      if (mio !== turno.current) return
      const nombre = e instanceof DOMException ? e.name : ''
      apagar(nombre === 'NotAllowedError' || nombre === 'SecurityError' ? 'denegada' : nombre === 'NotFoundError' ? 'no-disponible' : 'error')
    }
  }, [apagar])

  /** Copia el cuadro actual en memoria y apaga la cámara. Devuelve null si no se pudo o si se canceló antes. */
  const tomar = useCallback(async (video: HTMLVideoElement): Promise<Blob | null> => {
    const mio = turno.current
    const lienzo = document.createElement('canvas')
    lienzo.width = video.videoWidth
    lienzo.height = video.videoHeight
    lienzo.getContext('2d')?.drawImage(video, 0, 0)
    const foto = await new Promise<Blob | null>((listo) => lienzo.toBlob(listo, 'image/jpeg', CALIDAD))
    lienzo.width = 0
    lienzo.height = 0
    if (mio !== turno.current) return null
    apagar(foto ? 'apagada' : 'error')
    return foto
  }, [apagar])

  useEffect(() => {
    const ocultar = () => {
      if (!document.hidden) return
      if (activo.current) apagar('pausada')
      else if (esperando.current) apagar('interrumpida')
    }
    document.addEventListener('visibilitychange', ocultar)
    return () => {
      document.removeEventListener('visibilitychange', ocultar)
      apagar()
    }
  }, [apagar])

  return { estado, flujo, encender, apagar, tomar }
}
