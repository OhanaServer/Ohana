// Entrega a la página el sonido del micrófono mientras se dicta (OH-42). No guarda ni envía nada.
// Está en un archivo propio porque el navegador ejecuta los AudioWorklet fuera de la página.
class CapturaPcm extends AudioWorkletProcessor {
  process([entrada]) {
    if (entrada?.[0]) this.port.postMessage(entrada[0].slice())
    return true
  }
}
registerProcessor('captura-pcm', CapturaPcm)
