import { useEffect, useId, useRef, type ReactNode } from 'react'

type Props = { titulo: string; children: ReactNode; si: string; no: string; onSi: () => void; onNo: () => void }

/** Pide confirmar dentro de la página. El foco pasa a la pregunta y vuelve al control que la abrió. */
export function Pregunta({ titulo, children, si, no, onSi, onNo }: Props) {
  const id = useId()
  const encabezado = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const origen = document.activeElement as HTMLElement | null
    encabezado.current?.focus()
    return () => origen?.focus()
  }, [])
  return (
    <div className="diac-pregunta" role="group" aria-labelledby={id}>
      <h3 id={id} ref={encabezado} tabIndex={-1}>{titulo}</h3>
      {children}
      <div className="historial-acciones">
        <button type="button" className="boton" onClick={onSi}>{si}</button>
        <button type="button" className="boton secundario" onClick={onNo}>{no}</button>
      </div>
    </div>
  )
}
