const MB = 1024 * 1024

/** Límites de un informe. El del archivo es el del servidor (OH-43). */
export const LIMITES = {
  archivoBytes: 5 * MB,
  fotos: 5,
}

/** Modo de prueba. Al compilar es falso y la simulación se elimina. */
export const SIMULACION = import.meta.env.DEV && import.meta.env.MODE === 'prueba'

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
