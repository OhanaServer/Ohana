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

export function useMedidorRuido() {
    const [estado, setEstado] = useState<EstadoMedidor>('apagado')
    const [db, setDb] = useState<number | null>(null)
    const recursos = useRef<{ flujo: MediaStream; contexto: AudioContext; intervalo: number } | null>(null)
    const turno = useRef(0)
    const pidiendo = useRef(false)

    /** Libera el micrófono y el procesamiento. Se puede llamar varias veces. */
    const liberar = useCallback(() => {
        turno.current++
        const r = recursos.current
        recursos.current = null
        if (!r) return
        clearInterval(r.intervalo)
        r.flujo.getTracks().forEach((pista) => pista.stop())
        void r.contexto.close().catch(() => {})
    }, [])

    const detener = useCallback(() => {
        liberar()
        setDb(null)
        setEstado('apagado')
    }, [liberar])

    const iniciar = useCallback(async () => {
        if (recursos.current || pidiendo.current) return
        if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
            setEstado('no-disponible')
            return
        }
        const mio = ++turno.current
        setEstado('pidiendo')
        // Se crea dentro del clic: si se crea después de pedir permiso, el navegador lo deja en pausa y mide 0.
        const contexto = new AudioContext()
        const cerrar = () => void contexto.close().catch(() => {})
        let flujo: MediaStream
        pidiendo.current = true
        try {
            flujo = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
                video: false,
            })
        } catch (e) {
            pidiendo.current = false
            cerrar()
            if (mio !== turno.current) return
            const nombre = e instanceof DOMException ? e.name : ''
            setEstado(nombre === 'NotAllowedError' || nombre === 'SecurityError' ? 'denegado'
                : nombre === 'NotFoundError' ? 'no-disponible' : 'error')
            return
        }
        pidiendo.current = false
        // Si se detuvo o se salió del aula mientras se pedía permiso, se suelta de inmediato.
        if (mio !== turno.current) {
            flujo.getTracks().forEach((pista) => pista.stop())
            cerrar()
            return
        }
        try {
            if (contexto.state === 'suspended') await contexto.resume()
            const analizador = contexto.createAnalyser()
            analizador.fftSize = 2048
            // Solo entra al analizador. No se conecta a los parlantes ni a ninguna grabadora.
            contexto.createMediaStreamSource(flujo).connect(analizador)
            const muestras = new Float32Array(analizador.fftSize)
            let suave: number | null = null
            const intervalo = window.setInterval(() => {
                analizador.getFloatTimeDomainData(muestras)
                const actual = estimarDb(muestras)
                suave = suave === null ? actual : Math.round(suave + SUAVIZADO * (actual - suave))
                setDb(suave)
            }, CADA_MS)
            recursos.current = { flujo, contexto, intervalo }
            // Si el micrófono se desconecta o el permiso se retira, se apaga solo.
            flujo.getAudioTracks().forEach((pista) => pista.addEventListener('ended', () => {
                // Si ya se detuvo o se inició otra medición, este aviso llega tarde y se ignora.
                if (recursos.current?.flujo !== flujo) return
                liberar()
                setDb(null)
                setEstado('error')
            }))
            setEstado('midiendo')
        } catch {
            flujo.getTracks().forEach((pista) => pista.stop())
            cerrar()
            setEstado('error')
        }
    }, [liberar])

    // Al salir del aula se libera todo.
    useEffect(() => liberar, [liberar])

    return { estado, db, nivel: db === null ? null : nivelDe(db), iniciar, detener }
}