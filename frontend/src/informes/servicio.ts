const MB = 1024 * 1024

/** Límites provisionales de un informe. OH-43 (guardado) y OH-40 (transcripción) fijarán los definitivos: cámbialos solo aquí. */
export const LIMITES = {
  pdfBytes: 10 * MB,
  fotos: 5,
}

/** Tamaño legible, por ejemplo "2,4 MB". */
export function tamano(bytes: number): string {
  const enMb = bytes >= MB
  return `${(bytes / (enMb ? MB : 1024)).toLocaleString('es-EC', { maximumFractionDigits: 1 })} ${enMb ? 'MB' : 'KB'}`
}
