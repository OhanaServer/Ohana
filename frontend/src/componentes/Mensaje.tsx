import { useEffect, useRef, useState } from 'react'

/** Mensaje al llegar a una pantalla. La región aparece vacía y se llena después, para que el lector de pantalla lo anuncie. */
export function Mensaje({ texto }: { texto: string | null }) {
  const caja = useRef<HTMLDivElement>(null)
  const [listo, setListo] = useState(false)

  useEffect(() => {
    const espera = setTimeout(() => setListo(true), 150)
    return () => clearTimeout(espera)
  }, [])
  useEffect(() => {
    if (listo && texto) caja.current?.scrollIntoView({ block: 'nearest' })
  }, [listo, texto])

  return <div ref={caja} className="mensaje" role="status">{listo && texto && <p>{texto}</p>}</div>
}
