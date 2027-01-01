import { useEffect, useRef, useState, type ComponentType } from 'react'
import { Icono } from '../componentes/Icono'
import { LIMITES, SIN_VER, sumarVista, tamano, type Vistas } from './servicio'
import type { FalloVista, VistaPdf } from './VistaPdf'

type Fallo = 'noEsPdf' | 'formato' | 'incompleto' | 'vacio' | 'grande' | 'ilegible' | FalloVista
type Elegido = { archivo: File; Vista: ComponentType<Parameters<typeof VistaPdf>[0]>; vistas: Vistas; turno: number }
type Props = { hayPdf: boolean; onUsar: (pdf: File, vistas: Vistas) => void; onPendiente: (pendiente: boolean) => void }

const FALLOS: Record<Fallo, string> = {
  noEsPdf: 'Este archivo no es un PDF. Elige otro.',
  formato: 'El servidor no acepta el formato de este PDF. Ábrelo, guárdalo otra vez como PDF y elige esa copia.',
  incompleto: 'Este PDF está incompleto: le falta el final. Elige otra copia.',
  vacio: 'Este archivo está vacío. Elige otro.',
  grande: `Este archivo pesa más de ${tamano(LIMITES.archivoBytes)}. Elige uno más liviano.`,
  ilegible: 'No pudimos leer este archivo. Elige otro.',
  danado: 'Este PDF está dañado y no se puede abrir. Elige otro.',
  clave: 'Este PDF tiene clave. Elige una copia sin clave.',
  visor: 'No pudimos cargar la vista previa. Revisa tu internet y vuelve a elegir el archivo.',
}

/** Revisa el contenido, no solo el nombre, con las mismas reglas del servidor: versión 1.x o 2.x al inicio y %%EOF al final. */
async function revisar(archivo: File): Promise<Fallo | null> {
  if (archivo.size === 0) return 'vacio'
  try {
    const leer = async (desde: number, hasta?: number) => new TextDecoder('latin1').decode(await archivo.slice(desde, hasta).arrayBuffer())
    const inicio = await leer(0, 1024)
    if (!inicio.includes('%PDF-')) return 'noEsPdf'
    if (archivo.size > LIMITES.archivoBytes) return 'grande'
    if (!/^%PDF-[12]\.\d/.test(inicio)) return 'formato'
    if (!(await leer(Math.max(0, archivo.size - 1024))).includes('%%EOF')) return 'incompleto'
  } catch {
    return 'ilegible'
  }
  return null
}

/** Elegir un PDF. El archivo vive solo en memoria y no cuenta hasta verlo y pulsar "Usar este PDF". */
export function ElegirPdf({ hayPdf, onUsar, onPendiente }: Props) {
  const [elegido, setElegido] = useState<Elegido | null>(null)
  const [fallo, setFallo] = useState<Fallo | null>(null)
  const entrada = useRef<HTMLInputElement>(null)
  const boton = useRef<HTMLButtonElement>(null)
  const titulo = useRef<HTMLHeadingElement>(null)
  const turno = useRef(0) // solo cuenta el último archivo elegido

  useEffect(() => () => { turno.current++ }, [])
  useEffect(() => { if (elegido?.archivo) titulo.current?.focus() }, [elegido?.archivo])

  async function elegir(archivo: File | undefined) {
    // El campo se vacía para no retener el archivo y poder elegir el mismo otra vez.
    if (entrada.current) entrada.current.value = ''
    if (!archivo) return
    const mio = ++turno.current
    onPendiente(true) // desde que se elige, para no adjuntar mientras se revisa y se abre
    const motivo = await revisar(archivo)
    // La librería de PDF pesa: se descarga solo cuando hace falta.
    const modulo = motivo ? null : await import('./VistaPdf').catch(() => null)
    if (mio !== turno.current) return
    setFallo(motivo ?? (modulo ? null : 'visor'))
    setElegido(modulo && { archivo, Vista: modulo.VistaPdf, vistas: SIN_VER, turno: mio })
    onPendiente(modulo !== null)
  }

  function rechazar(motivo: FalloVista) {
    soltar()
    setFallo(motivo)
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
      <p>Hasta {tamano(LIMITES.archivoBytes)}.</p>
      <input ref={entrada} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void elegir(e.target.files?.[0])} />
      <button ref={boton} type="button" className="boton secundario" onClick={() => entrada.current?.click()}>{hayPdf || elegido ? 'Elegir otro PDF' : 'Elegir PDF'}</button>
      <div role="alert">{fallo && <p className="login-error"><Icono nombre="alerta" /><span>{FALLOS[fallo]}</span></p>}</div>
      {elegido && (
        <div className="confirmar">
          <h3 ref={titulo} tabIndex={-1}>{elegido.archivo.name}</h3>
          <p>{tamano(elegido.archivo.size)}</p>
          <elegido.Vista key={elegido.turno} pdf={elegido.archivo} onFallo={rechazar} onVista={(pagina, total) => setElegido((e) => e && { ...e, vistas: sumarVista(e.vistas, pagina, total) })} />
          <div className="decisiones">
            <button type="button" className="boton secundario" aria-disabled={elegido.vistas.total === 0} onClick={() => { if (elegido.vistas.total > 0) { onUsar(elegido.archivo, elegido.vistas); soltar() } }}>Usar este PDF</button>
            <button type="button" className="boton secundario" onClick={soltar}>Descartar</button>
          </div>
        </div>
      )}
    </section>
  )
}
