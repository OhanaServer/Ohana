/** Formato que acepta POST /ninos/{id}/voz: PCM de 16 bits little-endian, mono, 16 kHz y hasta 8 segundos. */
export const TASA_VOZ = 16_000
export const SEGUNDOS_VOZ = 8

/** Pasa las muestras del micrófono (de -1 a 1, a cualquier tasa) al formato de la API. */
export function aPcm16(trozos: Float32Array[], tasa: number): ArrayBuffer {
  const muestras = new Float32Array(trozos.reduce((n, t) => n + t.length, 0))
  let usadas = 0
  for (const t of trozos) { muestras.set(t, usadas); usadas += t.length }
  const paso = tasa / TASA_VOZ
  const largo = Math.min(Math.floor(muestras.length / paso), TASA_VOZ * SEGUNDOS_VOZ)
  const pcm = new DataView(new ArrayBuffer(largo * 2))
  for (let i = 0; i < largo; i++) {
    // Se promedian las muestras que caen en cada posición, para no meter ruido al bajar la tasa.
    const inicio = Math.floor(i * paso)
    const fin = Math.min(muestras.length, Math.max(inicio + 1, Math.floor((i + 1) * paso)))
    let suma = 0
    for (let j = inicio; j < fin; j++) suma += muestras[j]
    const valor = Math.max(-1, Math.min(1, suma / (fin - inicio)))
    pcm.setInt16(i * 2, Math.round(valor * 32767), true)
  }
  muestras.fill(0)
  return pcm.buffer
}
