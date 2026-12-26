import { useState, type MouseEvent } from 'react'

export type AvisoPendiente = { seccion: string; pantalla: string; boton: HTMLButtonElement }

/** Aviso de "todavía no está hecha". Al cerrarlo, el foco vuelve al botón que lo abrió. */
export function useAviso() {
  const [aviso, setAviso] = useState<AvisoPendiente | null>(null)
  return {
    aviso,
    abrir: (seccion: string, pantalla: string) => (e: MouseEvent<HTMLButtonElement>) =>
      setAviso({ seccion, pantalla, boton: e.currentTarget }),
    cerrar: () => {
      aviso?.boton.focus()
      setAviso(null)
    },
  }
}
