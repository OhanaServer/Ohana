import { useEffect, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions, OPS, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs'
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

// Este archivo se carga solo al elegir un PDF. Todo sale de nuestra propia app, sin CDN.
GlobalWorkerOptions.workerSrc = worker

/** Letras estándar y lectores de imágenes escaneadas. No incluye el motor de scripts de la librería. */
const RECURSOS = import.meta.glob<string>(
  ['/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm'],
  { query: '?url', import: 'default', eager: true, exhaustive: true },
)

class RecursosPropios {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const direccion = Object.entries(RECURSOS).find(([ruta]) => ruta.endsWith(`/${filename}`))?.[1]
    const respuesta = direccion ? await fetch(direccion) : null
    if (!respuesta?.ok) throw new Error('Recurso no disponible')
    return new Uint8Array(await respuesta.arrayBuffer())
  }
}

/** Si una imagen no se puede leer, la librería deja su lugar en blanco y no avisa. En un informe escaneado sería toda la página. */
async function imagenesCompletas(pagina: PDFPageProxy): Promise<boolean> {
  const { fnArray, argsArray } = await pagina.getOperatorList()
  const imagenes = fnArray.flatMap((orden, i) => orden === OPS.paintImageXObject || orden === OPS.paintImageXObjectRepeat ? [String(argsArray[i][0])] : [])
  // Con una función, get espera a que la imagen llegue. Una dañada llega vacía.
  const leidas = await Promise.all(imagenes.map((id) => new Promise((listo) => (id.startsWith('g_') ? pagina.commonObjs : pagina.objs).get(id, listo))))
  return leidas.every(Boolean)
}

const ANCHO = 1200 // píxeles: se lee bien al ampliar
const AREA_MAXIMA = 5_000_000 // los celulares fallan con imágenes enormes

export type FalloVista = 'danado' | 'clave' | 'visor'
/** onVista avisa de cada página que se mostró completa y de cuántas hay. */
type Props = { pdf: Blob; onVista: (pagina: number, total: number) => void; onFallo: (motivo: FalloVista) => void }

/** Dibuja cada página como imagen. No crea enlaces ni campos y no ejecuta scripts del archivo. */
export function VistaPdf({ pdf, onVista, onFallo }: Props) {
  const [documento, setDocumento] = useState<PDFDocumentProxy | null>(null)
  const [numero, setNumero] = useState(1)
  const [dibujada, setDibujada] = useState(0) // última página lista; 0: ninguna
  const [ilegible, setIlegible] = useState(0) // página que no se pudo dibujar
  const lienzo = useRef<HTMLCanvasElement>(null)
  const avisar = useRef({ onVista, onFallo })

  useEffect(() => { avisar.current = { onVista, onFallo } })
  useEffect(() => {
    let vigente = true
    let cerrar = () => {}
    void (async () => {
      const data = new Uint8Array(await pdf.arrayBuffer())
      if (!vigente) return
      // verbosity 0: la librería no escribe en la consola avisos sobre el contenido.
      const carga = getDocument({ data, verbosity: 0, enableXfa: false, useWorkerFetch: false, BinaryDataFactory: RecursosPropios })
      cerrar = () => void carga.destroy().catch(() => {})
      const abierto = await carga.promise
      if (vigente) setDocumento(abierto)
    })().catch((e: unknown) => {
      if (!vigente) return
      const nombre = e instanceof Error ? e.name : ''
      avisar.current.onFallo(nombre === 'PasswordException' ? 'clave' : nombre === 'InvalidPDFException' ? 'danado' : 'visor')
    })
    return () => {
      vigente = false
      cerrar()
    }
  }, [pdf])
  useEffect(() => {
    const destino = lienzo.current
    if (!documento || !destino) return
    let vigente = true
    let tarea: RenderTask | null = null
    void (async () => {
      const pagina = await documento.getPage(numero)
      if (!vigente) return
      const { width, height } = pagina.getViewport({ scale: 1 })
      const viewport = pagina.getViewport({ scale: Math.min(ANCHO / width, Math.sqrt(AREA_MAXIMA / (width * height))) })
      destino.width = Math.max(1, Math.floor(viewport.width))
      destino.height = Math.max(1, Math.floor(viewport.height))
      tarea = pagina.render({ canvas: destino, viewport })
      await tarea.promise
      const completa = await imagenesCompletas(pagina)
      if (!vigente) return
      if (!completa) throw new Error('Página incompleta')
      setDibujada(numero)
      avisar.current.onVista(numero, documento.numPages)
    })().catch(() => {
      if (!vigente) return
      if (numero === 1) avisar.current.onFallo('danado')
      else setIlegible(numero)
    })
    return () => {
      vigente = false
      tarea?.cancel()
      // Sin tamaño, el navegador suelta los píxeles de la página.
      destino.width = 0
      destino.height = 0
    }
  }, [documento, numero])

  const total = documento?.numPages ?? 0
  const lista = dibujada === numero

  function pasar(a: number) {
    if (a < 1 || a > total) return
    setDibujada(0)
    setIlegible(0)
    setNumero(a)
  }

  return (
    <div className="vista-pdf">
      <p role="status">{ilegible ? `No pudimos mostrar la página ${ilegible}: está dañada o le falta algo. Así este PDF no se puede adjuntar. Usa otra copia.` : lista ? `Página ${numero} de ${total}` : 'Preparando la vista previa…'}</p>
      <canvas ref={lienzo} role="img" aria-label={`Vista previa de la página ${numero}`} hidden={!lista} />
      {total > 1 && (
        <div className="decisiones">
          <button type="button" className="boton secundario" aria-disabled={numero === 1} onClick={() => pasar(numero - 1)}>Anterior</button>
          <button type="button" className="boton secundario" aria-disabled={numero === total} onClick={() => pasar(numero + 1)}>Siguiente</button>
        </div>
      )}
    </div>
  )
}
