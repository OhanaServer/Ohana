import { useEffect, useRef, useState } from 'react'
import type { VistaImportacion } from '../api/cliente'

const TANDA = 50

/** Los errores de una misma fila van juntos. El mensaje es el del servidor. */
export function ErroresPorFila({ errores }: Pick<VistaImportacion, 'errores'>) {
  const [visibles, setVisibles] = useState(TANDA)
  const primeraNueva = useRef<HTMLLIElement>(null)
  // Al pedir más, el foco pasa a la primera fila nueva: el botón puede desaparecer.
  useEffect(() => { if (visibles > TANDA) primeraNueva.current?.focus() }, [visibles])

  const filas = new Map<number, typeof errores>()
  for (const e of errores) filas.set(e.fila, [...filas.get(e.fila) ?? [], e])
  const lista = [...filas].sort(([a], [b]) => a - b)
  const faltan = lista.length - visibles

  return (
    <>
      <ul className="importar-errores">
        {lista.slice(0, visibles).map(([fila, suyos], i) => (
          <li key={fila} ref={i === visibles - TANDA ? primeraNueva : undefined} tabIndex={-1}>
            <strong>Fila {fila}</strong>
            <ul>{suyos.map((e, n) => <li key={n}><b>{e.campo}:</b> {e.mensaje}</li>)}</ul>
          </li>
        ))}
      </ul>
      {faltan > 0 && (
        <>
          <p>Se muestran {visibles} de {lista.length} filas.</p>
          <button type="button" className="boton secundario" onClick={() => setVisibles(visibles + TANDA)}>Ver {Math.min(TANDA, faltan)} más</button>
        </>
      )}
    </>
  )
}
