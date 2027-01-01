import { jsPDF } from 'jspdf'
import { LIMITES, noAdmitidas } from './servicio'

// Este archivo se carga solo al crear un PDF. Todo ocurre en el navegador: nada se envía ni se guarda.
const MARGEN = 18 // milímetros
const LINEA = 6.5
const LETRA = 12

/** Tamaños que se prueban si el PDF no cabe. Con el último, un informe todavía se puede leer. */
const REDUCCIONES = [{ lado: 1920, calidad: 0.8 }, { lado: 1600, calidad: 0.7 }, { lado: 1400, calidad: 0.6 }]

type Contenido = { alias: string; fecha: Date; resumen: string; fotos: Blob[] }
/** null: no cabe en el límite ni con las fotos reducidas. */
export type PdfCreado = { bytes: Uint8Array<ArrayBuffer>; reducidas: boolean } | null

/** Une las fotos y el resumen en un PDF con el alias y la fecha en cada página. */
export async function crearPdf(contenido: Contenido): Promise<PdfCreado> {
  let bytes = armar(contenido, await Promise.all(contenido.fotos.map(leer)))
  if (bytes.length <= LIMITES.archivoBytes) return { bytes, reducidas: false }
  if (contenido.fotos.length === 0) return null
  for (const reduccion of REDUCCIONES) {
    const fotos: Uint8Array[] = []
    // De una en una: varias imágenes abiertas a la vez pueden agotar la memoria de un celular.
    for (const foto of contenido.fotos) fotos.push(await leer(await reducir(foto, reduccion)))
    bytes = armar(contenido, fotos)
    if (bytes.length <= LIMITES.archivoBytes) return { bytes, reducidas: true }
  }
  return null
}

const leer = async (foto: Blob) => new Uint8Array(await foto.arrayBuffer())

async function reducir(foto: Blob, { lado, calidad }: (typeof REDUCCIONES)[number]): Promise<Blob> {
  const imagen = await createImageBitmap(foto)
  const escala = Math.min(1, lado / Math.max(imagen.width, imagen.height))
  const lienzo = document.createElement('canvas')
  lienzo.width = Math.round(imagen.width * escala)
  lienzo.height = Math.round(imagen.height * escala)
  lienzo.getContext('2d')?.drawImage(imagen, 0, 0, lienzo.width, lienzo.height)
  imagen.close()
  const nueva = await new Promise<Blob | null>((listo) => lienzo.toBlob(listo, 'image/jpeg', calidad))
  lienzo.width = 0
  lienzo.height = 0
  if (!nueva) throw new Error('No se pudo reducir la foto')
  return nueva
}

function armar({ alias, fecha, resumen }: Contenido, fotos: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const nombre = noAdmitidas(alias).reduce((a, c) => a.replaceAll(c, '?'), alias)
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true })
  // El título no lleva el alias: algunos programas lo muestran fuera del documento.
  pdf.setProperties({ title: 'Informe externo' }).setLanguage('es')
  // jsPDF empieza con una página. Se quita para que cada parte agregue la suya con su orientación.
  pdf.deletePage(1)
  const dia = new Intl.DateTimeFormat('es-EC', { dateStyle: 'long', timeZone: 'America/Guayaquil' }).format(fecha)

  /** Página nueva con su encabezado. Devuelve la altura donde empieza el contenido. */
  function pagina(orientacion: 'p' | 'l', titulo: string) {
    pdf.addPage('a4', orientacion)
    pdf.setFont('helvetica', 'normal').setFontSize(10)
    pdf.text(pdf.splitTextToSize(`Informe externo de ${nombre}. ${dia}`, ancho())[0], MARGEN, MARGEN)
    pdf.setFont('helvetica', 'bold').setFontSize(14)
    pdf.text(titulo, MARGEN, MARGEN + 9)
    pdf.setFont('helvetica', 'normal').setFontSize(LETRA)
    return MARGEN + 18
  }
  const ancho = () => pdf.internal.pageSize.getWidth() - 2 * MARGEN
  const fondo = () => pdf.internal.pageSize.getHeight() - MARGEN

  if (resumen) {
    let y = pagina('p', 'Resumen')
    for (const linea of pdf.splitTextToSize(resumen, ancho()) as string[]) {
      if (y > fondo() - LINEA) y = pagina('p', 'Resumen (continúa)')
      pdf.text(linea, MARGEN, y)
      y += LINEA
    }
  }
  fotos.forEach((foto, i) => {
    const { width, height } = pdf.getImageProperties(foto)
    const y = pagina(width > height ? 'l' : 'p', `Foto ${i + 1} de ${fotos.length}`)
    const escala = Math.min(ancho() / width, (fondo() - LINEA - y) / height)
    // Con nombre propio: sin él, jsPDF compara solo la mitad de los bytes y puede repetir una foto en lugar de otra.
    pdf.addImage(foto, 'JPEG', MARGEN, y, width * escala, height * escala, `foto-${i}`)
  })

  const total = pdf.getNumberOfPages()
  pdf.setFont('helvetica', 'normal').setFontSize(10)
  for (let n = 1; n <= total; n++) {
    pdf.setPage(n)
    pdf.text(`Página ${n} de ${total}`, MARGEN, fondo() + 4)
  }
  return new Uint8Array(pdf.output('arraybuffer'))
}
