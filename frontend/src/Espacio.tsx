import type { Rol } from './api/sesion'
import { MarcoEntrada } from './componentes/MarcoEntrada'

const ESPACIOS: Record<Rol, { titulo: string; texto: string }> = {
  DOCENTE: { titulo: 'Espacio docente', texto: 'Aquí verás a tus estudiantes y su pasaporte.' },
  DECE_INCLUSION: { titulo: 'Espacio de Inclusión', texto: 'Aquí revisarás los registros y los pasaportes.' },
  REPRESENTANTE: { titulo: 'Espacio familiar', texto: 'Aquí verás cómo le fue a tu hijo y la guía para casa.' },
}

/** Página provisional de cada rol. */
export function Espacio({ rol, onCerrar }: { rol: Rol; onCerrar: () => void }) {
  const { titulo, texto } = ESPACIOS[rol]
  return (
    <MarcoEntrada accion={<button className="boton secundario" onClick={onCerrar}>Cerrar sesión</button>}>
      <h1 tabIndex={-1}>{titulo}</h1>
      <p className="entrada-texto">{texto} Esta página es provisional.</p>
    </MarcoEntrada>
  )
}
