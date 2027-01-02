import { Estado, type TipoEstado } from './Estado'
import { Icono } from './Icono'

type Props = {
  alias: string
  curso: string
  estado: TipoEstado
  detalle: string
  accion: string
  onAccion: () => void
}

export function TarjetaEstudiante({ alias, curso, estado, detalle, accion, onAccion }: Props) {
  return (
    <article className="tarjeta-estudiante">
      <h3>{alias}</h3>
      <Estado tipo={estado} />
      <p>{curso}</p>
      <p>{detalle}</p>
      <button className="enlace" aria-label={`${accion}: ${alias}`} onClick={onAccion}>{accion} <Icono nombre="flecha" /></button>
    </article>
  )
}
