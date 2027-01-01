import { useCallback, useEffect, useRef, useState } from 'react'
import { ErrorApi } from '../api/cliente'
import { aPcm16, SEGUNDOS_VOZ } from './pcm'

/**
 * Dictado del docente (OH-42) y crisis por voz (OH-18).
 *
 * Privacidad: empieza solo cuando el adulto pulsa el botón y dura como máximo 8 segundos.
 * No se usa MediaRecorder ni se guarda audio: las muestras viven en memoria, se envían una vez
 * para obtener el resultado y se borran. El resultado vuelve editable y no queda registrado.
 */
export type EstadoDictado =
  | 'apagado' | 'pidiendo' | 'escuchando' | 'procesando' | 'listo' | 'cancelado'
  | 'denegado' | 'sin-microfono' | 'no-entendido' | 'no-disponible'

type Captura = {
  control: AbortController
  trozos: Float32Array[]
  contexto?: AudioContext
  flujo?: MediaStream
  nodo?: AudioWorkletNode
  limite?: number
}

/** Suelta el micrófono y el procesamiento. Se puede llamar varias veces. */
function soltar(c: Captura) {
  clearTimeout(c.limite)
  if (c.nodo) c.nodo.port.onmessage = null
  c.nodo?.disconnect()
  c.flujo?.getTracks().forEach((pista) => { pista.onended = null; pista.stop() })
  if (c.contexto && c.contexto.state !== 'closed') void c.contexto.close().catch(() => {})
}

function borrar(c: Captura) {
  for (const t of c.trozos) t.fill(0)
  c.trozos.length = 0
}

type Opciones<T> = {
  /** Convierte el audio en texto o en una selección. Recibe una señal que se cancela al salir de la pantalla. */
  transcribir: (pcm: ArrayBuffer, senal: AbortSignal) => Promise<T>
  /** Entrega el resultado para el mismo campo en el que se empezó a dictar. */
  alResultado: (resultado: T, campo: string) => void
  /** Devuelve true si la vista ya atendió el error (por ejemplo, acceso denegado). */
  alError: (e: unknown) => boolean
}

export function useDictado<T>(opciones: Opciones<T>) {
  const [estado, setEstado] = useState<EstadoDictado>('apagado')
  const [campo, setCampo] = useState('')
  const captura = useRef<Captura | null>(null)
  const ultimas = useRef(opciones)
  useEffect(() => { ultimas.current = opciones })

  /** Suelta el micrófono y descarta lo pendiente. */
  const descartar = useCallback(() => {
    const c = captura.current
    captura.current = null
    if (!c) return
    c.control.abort()
    soltar(c)
    borrar(c)
  }, [])

  const iniciar = useCallback(async (destino: string) => {
    if (captura.current) return
    setCampo(destino)
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') return setEstado('sin-microfono')
    const c: Captura = { control: new AbortController(), trozos: [] }
    captura.current = c
    const vigente = () => captura.current === c
    const fallar = (motivo: EstadoDictado) => {
      if (!vigente()) return
      descartar()
      setEstado(motivo)
    }

    /** Suelta el micrófono primero y solo después pide el texto. */
    const enviar = async () => {
      if (!vigente() || c.limite === undefined) return
      soltar(c)
      c.limite = undefined
      const pcm = aPcm16(c.trozos, c.contexto!.sampleRate)
      borrar(c)
      if (pcm.byteLength === 0) return fallar('no-entendido')
      setEstado('procesando')
      try {
        const resultado = await ultimas.current.transcribir(pcm, c.control.signal)
        if (!vigente()) return
        captura.current = null
        ultimas.current.alResultado(resultado, destino)
        setEstado('listo')
      } catch (e) {
        if (!vigente()) return
        if (ultimas.current.alError(e)) return fallar('apagado')
        fallar(e instanceof ErrorApi && e.tipo === 'datos-invalidos' ? 'no-entendido' : 'no-disponible')
      } finally {
        new Uint8Array(pcm).fill(0)
      }
    }
    terminarActual.current = enviar

    setEstado('pidiendo')
    try {
      // Se crea dentro del clic: si se crea después de pedir permiso, el navegador lo deja en pausa.
      c.contexto = new AudioContext()
      // Todo lo que puede tardar se prepara antes de abrir el micrófono, para que nunca pase del límite.
      await c.contexto.audioWorklet.addModule('/captura-pcm.js')
      if (c.contexto.state === 'suspended') await c.contexto.resume()
      if (!vigente()) return soltar(c)
    } catch {
      if (vigente()) fallar('no-disponible')
      else soltar(c)
      return
    }
    try {
      c.flujo = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false })
    } catch (e) {
      const nombre = e instanceof Error ? e.name : ''
      return fallar(nombre === 'NotAllowedError' || nombre === 'SecurityError' ? 'denegado' : 'sin-microfono')
    }
    // Si se salió de la pantalla mientras se pedía permiso, se suelta de inmediato.
    if (!vigente()) return soltar(c)
    // El límite empieza apenas se obtiene el micrófono. Es el respaldo del que cuenta muestras en captura-pcm.js:
    // el primero que llega envía, y el otro ya no hace nada.
    c.limite = window.setTimeout(enviar, SEGUNDOS_VOZ * 1000)
    try {
      for (const pista of c.flujo.getAudioTracks()) pista.onended = () => fallar('sin-microfono')
      c.nodo = new AudioWorkletNode(c.contexto, 'captura-pcm', { numberOfOutputs: 0, processorOptions: { segundos: SEGUNDOS_VOZ } })
      c.nodo.port.onmessage = ({ data }: MessageEvent<Float32Array | 'fin'>) => {
        if (data === 'fin') void enviar()
        else c.trozos.push(data)
      }
      c.contexto.createMediaStreamSource(c.flujo).connect(c.nodo)
      setEstado('escuchando')
    } catch {
      fallar('no-disponible')
    }
  }, [descartar])

  const terminarActual = useRef<() => void>(() => {})
  const terminar = useCallback(() => terminarActual.current(), [])

  // Al salir o cambiar de estudiante se suelta el micrófono y se descarta lo pendiente.
  useEffect(() => descartar, [descartar])

  /** El adulto cancela: se suelta el micrófono y se ignora cualquier respuesta. Con `apagado` no se anuncia, porque se sigue por otro camino. */
  const cancelar = useCallback((queda: 'cancelado' | 'apagado' = 'cancelado') => {
    descartar()
    setEstado(queda)
  }, [descartar])

  return { estado, campo, iniciar, terminar, cancelar }
}
