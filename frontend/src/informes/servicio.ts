const MB = 1024 * 1024

/** Límites de un informe. El del archivo es el del servidor (OH-43). */
export const LIMITES = {
  archivoBytes: 5 * MB,
  fotos: 5,
}

/** Modo de prueba. Al compilar es falso y la simulación se elimina. */
export const SIMULACION = import.meta.env.DEV && import.meta.env.MODE === 'prueba'

/** Letras que la fuente del PDF no puede escribir, como emojis. Se avisan antes: nunca se quitan sin decirlo. */
export function noAdmitidas(texto: string): string[] {
  // Windows-1252: español y otros idiomas de Europa occidental, con comillas, guiones y puntos suspensivos.
  const raras = texto.match(/[^\n\x20-\x7E\u00A0-\u00FF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu) ?? []
  return [...new Set(raras)]
}

/** Une las tildes sueltas a su letra, unifica saltos y tabuladores y quita marcas que no se ven. No cambia lo que se lee. */
export const ordenar = (texto: string) => texto.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/\u00AD|\u200B|\u200C|\u200D|\u2060|\uFE0F|\uFEFF/g, '').trim()

/** Tamaño legible, por ejemplo "2,4 MB". */
export function tamano(bytes: number): string {
  const enMb = bytes >= MB
  return `${(bytes / (enMb ? MB : 1024)).toLocaleString('es-EC', { maximumFractionDigits: 1 })} ${enMb ? 'MB' : 'KB'}`
}

/** Páginas de un PDF que ya se mostraron completas. total 0: todavía no se sabe cuántas tiene. */
export type Vistas = { paginas: number[]; total: number }
export const SIN_VER: Vistas = { paginas: [], total: 0 }
export const sumarVista = ({ paginas }: Vistas, pagina: number, total: number): Vistas =>
  ({ paginas: paginas.includes(pagina) ? paginas : [...paginas, pagina], total })

/** Huella con la que el servidor identifica cada archivo. */
export async function huella(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const resumen = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(resumen, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Por partes: con un archivo grande de una sola vez, el navegador falla. */
export function aBase64(bytes: Uint8Array): string {
  let texto = ''
  for (let i = 0; i < bytes.length; i += 0x8000) texto += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(texto)
}
