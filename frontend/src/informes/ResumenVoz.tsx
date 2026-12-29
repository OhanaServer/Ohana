import { useId } from 'react'

type Props = { texto: string; onTexto: (texto: string) => void }

/** Resumen del informe, escrito por el adulto. */
export function ResumenVoz({ texto, onTexto }: Props) {
  const id = useId()
  return (
    <section className="permiso" aria-labelledby="via-resumen">
      <h2 id="via-resumen">Resumen</h2>
      <div className="campo">
        <label htmlFor={id}>Resumen del informe</label>
        <p id={`${id}-ayuda`}>Escribe lo más útil para apoyar en la escuela. No pongas nombres reales.</p>
        {/* Sin corrector: algunos navegadores envían el texto a otra empresa para revisarlo. */}
        <textarea id={id} rows={5} value={texto} autoComplete="off" spellCheck={false} aria-describedby={`${id}-ayuda`} onChange={(e) => onTexto(e.target.value)} />
      </div>
    </section>
  )
}
