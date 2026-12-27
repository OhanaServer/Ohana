import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Medidor de ruido del aula (OH-54).
 *
 * Privacidad: el audio solo pasa por un AnalyserNode en la memoria del navegador.
 * No se usa MediaRecorder, no se guarda nada y no se envía nada a ningún servidor.
 * Solo se conserva un número: el nivel estimado.
 */

/** Referencia: 0 dBFS (la señal máxima del micrófono) se toma como 94 dB. No está calibrado. */
export const REFERENCIA_DB = 94
const CADA_MS = 250
const SUAVIZADO = 0.3 // 0 = no cambia, 1 = sin suavizar

export type Nivel = 'tranquilo' | 'moderado' | 'alto'
export type EstadoMedidor = 'apagado' | 'pidiendo' | 'midiendo' | 'denegado' | 'no-disponible' | 'error'

/** Límites orientativos para un aula, en dB aproximados. */
export function nivelDe(db: number): Nivel {
    if (db < 55) return 'tranquilo'
    if (db < 70) return 'moderado'
    return 'alto'
}

/** Convierte muestras de -1 a 1 en dB aproximados según la referencia. */
export function estimarDb(muestras: Float32Array): number {
    let suma = 0
    for (const m of muestras) suma += m * m
    const rms = Math.sqrt(suma / Math.max(1, muestras.length))
    const dbfs = 20 * Math.log10(Math.max(rms, 1e-8))
    return Math.max(0, Math.round(dbfs + REFERENCIA_DB))
}

/** Lo que se va adquiriendo al iniciar. Se registra apenas existe, para poder soltarlo en cualquier momento. */
type Recursos = { contexto?: AudioContext; flujo?: MediaStream; intervalo?: number; quitarListeners?: () => void }

/** Suelta lo que haya: intervalo, micrófono y AudioContext. Se puede llamar varias veces. */
function soltar(r: Recursos) {
    if (r.intervalo !== undefined) clearInterval(r.intervalo)
    r.intervalo = undefined
    r.quitarListeners?.()
    r.quitarListeners = undefined
    r.flujo?.getTracks().forEach((pista) => pista.stop())
    r.flujo = undefined
    if (r.contexto && r.contexto.state !== 'closed') void r.contexto.close().catch(() => {})
}

export function useMedidorRuido() {
    const [estado, setEstado] = useState<EstadoMedidor>('apagado')
    const [db, setDb] = useState<number | null>(null)
    // Medición en curso, incluso mientras se pide permiso o se reanuda el audio.
    const recursos = useRef<Recursos | null>(null)

    /** Libera el micrófono y el procesamiento. Se puede llamar varias veces. */
    const liberar = useCallback(() => {
        const r = recursos.current
        recursos.current = null
        if (r) soltar(r)
    }, [])

    const detener = useCallback(() => {
        liberar()
        setDb(null)
        setEstado('apagado')
    }, [liberar])

    const iniciar = useCallback(async () => {
        if (recursos.current) return
        if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
            setEstado('no-disponible')
            return
        }
        const r: Recursos = {}
        recursos.current = r
        // Tras cada espera se comprueba que esta medición siga vigente (no se detuvo ni se salió del aula).
        const vigente = () => recursos.current === r
        setEstado('pidiendo')
        try {
            // Se crea dentro del clic: si se crea después de pedir permiso, el navegador lo deja en pausa y mide 0.
            r.contexto = new AudioContext()
        } catch {
            liberar()
            setEstado('error')
            return
        }
        try {
            r.flujo = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
                video: false,
            })
        } catch (e) {
            if (!vigente()) { soltar(r); return }
            liberar()
            const nombre = e instanceof DOMException ? e.name : ''
            setEstado(nombre === 'NotAllowedError' || nombre === 'SecurityError' ? 'denegado'
                : nombre === 'NotFoundError' ? 'no-disponible' : 'error')
            return
        }
        // Si se detuvo o se salió del aula mientras se pedía permiso, se suelta de inmediato.
        if (!vigente()) { soltar(r); return }
        try {
            const contexto = r.contexto
            const flujo = r.flujo
            const pistas = flujo.getAudioTracks()
            const hayAudio = () => pistas.length > 0 && pistas.every((pista) => pista.readyState === 'live')
            const sinMicrofono = () => {
                if (!vigente()) return
                liberar()
                setDb(null)
                setEstado('no-disponible')
            }
            // El micrófono puede desconectarse mientras resume() sigue pendiente.
            r.quitarListeners = () => pistas.forEach((pista) => pista.removeEventListener('ended', sinMicrofono))
            pistas.forEach((pista) => pista.addEventListener('ended', sinMicrofono))
            if (!hayAudio()) return sinMicrofono()

            if (contexto.state === 'suspended') await contexto.resume()
            if (!vigente()) { soltar(r); return }
            if (!hayAudio()) return sinMicrofono()

            const analizador = contexto.createAnalyser()
            analizador.fftSize = 2048
            // Solo entra al analizador. No se conecta a los parlantes ni a ninguna grabadora.
            contexto.createMediaStreamSource(flujo).connect(analizador)
            const muestras = new Float32Array(analizador.fftSize)
            let suave: number | null = null
            r.intervalo = window.setInterval(() => {
                analizador.getFloatTimeDomainData(muestras)
                const actual = estimarDb(muestras)
                suave = suave === null ? actual : Math.round(suave + SUAVIZADO * (actual - suave))
                setDb(suave)
            }, CADA_MS)
            setEstado('midiendo')
        } catch {
            if (!vigente()) { soltar(r); return }
            liberar()
            setEstado('error')
        }
    }, [liberar])

    // Al salir del aula se libera todo, también lo que se estaba adquiriendo.
    useEffect(() => liberar, [liberar])

    return { estado, db, nivel: db === null ? null : nivelDe(db), iniciar, detener }
}
