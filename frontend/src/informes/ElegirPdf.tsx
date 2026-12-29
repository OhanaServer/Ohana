import { useEffect, useRef, useState } from 'react'
import { Icono } from '../componentes/Icono'
import { LIMITES, tamano } from './servicio'

type Fallo = 'noEsPdf' | 'vacio' | 'grande' | 'ilegible'
type Props = { hayPdf: boolean; onUsar: (pdf: File) => void; onPendiente: (pendiente: boolean) => void }

const FALLOS: Record<Fallo, string> = {
  noEsPdf: 'Este archivo no es un PDF. Elige otro.',
  vacio: 'Este archivo está vacío. Elige otro.',
  grande: `Este archivo pesa más de ${tamano(LIMITES.pdfBytes)}. Elige uno más liviano.`,
  ilegible: 'No pudimos leer este archivo. Elige otro.',
}

/** Revisa el contenido, no solo el nombre: un PDF lleva su marca en los primeros 1024 bytes. */
async function revisar(archivo: File): Promise<Fallo | null> {
  if (archivo.size === 0) return 'vacio'
  try {
    const inicio = new TextDecoder('latin1').decode(await archivo.slice(0, 1024).arrayBuffer())
    if (!inicio.includes('%PDF-')) return 'noEsPdf'
  } catch {
    return 'ilegible'
  }
  return archivo.size > LIMITES.pdfBytes ? 'grande' : null
}

/** Elegir un PDF. El archivo vive solo en memoria y no cuenta hasta pulsar "Usar este PDF". */
export function ElegirPdf({ hayPdf, onUsar, onPendiente }: Props) {
  const [elegido, setElegido] = useState<File | null>(null)
  const [fallo, setFallo] = useState<Fallo | null>(null)
  const entrada = useRef<HTMLInputElement>(null)
  const boton = useRef<HTMLButtonElement>(null)
  const titulo = useRef<HTMLHeadingElement>(null)
  const turno = useRef(0) // solo cuenta el último archivo elegido

  useEffect(() => () => { turno.current++ }, [])
  useEffect(() => { if (elegido) titulo.current?.focus() }, [elegido])

  async function elegir(archivo: File | undefined) {
    // El campo se vacía para no retener el archivo y poder elegir el mismo otra vez.
    if (entrada.current) entrada.current.value = ''
    if (!archivo) return
    const mio = ++turno.current
    const motivo = await revisar(archivo)
    if (mio !== turno.current) return
    setFallo(motivo)
    setElegido(motivo ? null : archivo)
    onPendiente(!motivo)
  }

  function soltar() {
    turno.current++
    setElegido(null)
    onPendiente(false)
    boton.current?.focus()
  }

  return (
    <section className="permiso" aria-labelledby="via-pdf">
      <h2 id="via-pdf">Archivo PDF</h2>
      <p>Hasta {tamano(LIMITES.pdfBytes)}.</p>
      <input ref={entrada} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void elegir(e.target.files?.[0])} />
      <button ref={boton} type="button" className="boton secundario" onClick={() => entrada.current?.click()}>{hayPdf || elegido ? 'Elegir otro PDF' : 'Elegir PDF'}</button>
      <div role="alert">{fallo && <p className="login-error"><Icono nombre="alerta" /><span>{FALLOS[fallo]}</span></p>}</div>
      {elegido && (
        <div className="confirmar">
          <h3 ref={titulo} tabIndex={-1}>{elegido.name}</h3>
          <p>{tamano(elegido.size)}</p>
          <div className="decisiones">
            <button type="button" className="boton secundario" onClick={() => { onUsar(elegido); soltar() }}>Usar este PDF</button>
            <button type="button" className="boton secundario" onClick={soltar}>Descartar</button>
          </div>
        </div>
      )}
    </section>
  )
}
