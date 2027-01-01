// Entrega a la página el sonido del micrófono mientras se dicta (OH-42). No guarda ni envía nada.
// Está en un archivo propio porque el navegador ejecuta los AudioWorklet fuera de la página.
// El límite se cuenta aquí en muestras: si la página está ocupada, su temporizador puede atrasarse.
class CapturaPcm extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super()
    this.faltan = Math.floor(processorOptions.segundos * sampleRate) // sampleRate: la frecuencia real del contexto
  }

  process([entrada]) {
    if (this.faltan === 0) return false
    if (!entrada?.[0]) return true
    const trozo = entrada[0].slice(0, this.faltan)
    this.faltan -= trozo.length
    this.port.postMessage(trozo)
    if (this.faltan > 0) return true
    this.port.postMessage('fin')
    return false
  }
}
registerProcessor('captura-pcm', CapturaPcm)
