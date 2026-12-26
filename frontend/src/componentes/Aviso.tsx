import { useEffect, useRef } from 'react'
import type { AvisoPendiente } from './useAviso'

type Props = { seccion: string; aviso: AvisoPendiente | null; onCerrar: () => void }

/** Aviso dentro de la sección del botón pulsado. El role="status" está siempre para que el lector de pantalla lo anuncie. */
export function Aviso({ seccion, aviso, onCerrar }: Props) {
  const caja = useRef<HTMLDivElement>(null)
  const visible = aviso?.seccion === seccion ? aviso : null

  useEffect(() => {
    if (visible) caja.current?.scrollIntoView({ block: 'nearest' })
  }, [visible])

  return (
    <div ref={caja} className="aviso" role="status">
      {visible && (
        <p>
          <span>“{visible.pantalla}” todavía no está hecha.</span>
          <button className="enlace" onClick={onCerrar}>Cerrar</button>
        </p>
      )}
    </div>
  )
}
