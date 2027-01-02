import { useId, type ComponentProps } from 'react'
import { Icono } from './Icono'

type Props = Omit<ComponentProps<'input'>, 'id'> & { etiqueta: string; ayuda?: string; error?: string }

/** Campo con etiqueta visible. El lector de pantalla lee la ayuda y el error junto al campo. */
export function CampoTexto({ etiqueta, ayuda, error, ...input }: Props) {
  const id = useId()
  const descripcion = [ayuda && `${id}-ayuda`, error && `${id}-error`].filter(Boolean).join(' ')
  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      {ayuda && <p id={`${id}-ayuda`}>{ayuda}</p>}
      {/* Al llegar con el teclado, el navegador podría dejar el campo cortado abajo. */}
      <input onFocus={(e) => e.currentTarget.scrollIntoView({ block: 'nearest' })} {...input} id={id} aria-invalid={error ? true : undefined} aria-describedby={descripcion || undefined} />
      {error && <p id={`${id}-error`} className="campo-error"><Icono nombre="alerta" /><span>{error}</span></p>}
    </div>
  )
}
