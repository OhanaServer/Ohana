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
export const ordenar = (texto: string) => texto.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\u00AD\u200B-\u200D\u2060\uFE0F\uFEFF]/g, '').trim()

/** Tamaño legible, por ejemplo "2,4 MB". */
export function tamano(bytes: number): string {
  const enMb = bytes >= MB
  return `${(bytes / (enMb ? MB : 1024)).toLocaleString('es-EC', { maximumFractionDigits: 1 })} ${enMb ? 'MB' : 'KB'}`
}

/** Lo que la persona revisó y confirmó. Nunca incluye capturas descartadas ni audio. */
export type Informe = { pdf: File | null; fotos: Blob[]; resumen: string }

/** incierto: se envió, pero no llegó la respuesta. No se puede decir que se guardó. */
export type FalloServicio = 'sinRed' | 'incierto' | 'sesion' | 'permiso' | 'servidor'

export type ServicioInformes = {
  guardar: (perfilId: string, informe: Informe, cancelar: AbortSignal) => Promise<'ok' | FalloServicio>
}

/**
 * TODO (OH-43): falta conectar el guardado. Fuera del modo de prueba no hay servicio
 * y la pantalla lo dice. Al compilar, la simulación se elimina.
 */
export const servicio: ServicioInformes | null = SIMULACION
  ? {
      guardar: async (perfilId, informe) => {
        const prueba = await import('./prueba').catch(() => null)
        return prueba ? prueba.guardar(perfilId, informe) : 'sinRed'
      },
    }
  : null
