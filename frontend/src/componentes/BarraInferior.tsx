import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { Icono } from './Icono'

type Enlace = { texto: string; href: string; icono: ComponentProps<typeof Icono>['nombre']; actual?: boolean }

/** Queda fija abajo. Si ocupa más de un cuarto de la pantalla, pasa al final de la página. */
export function BarraInferior({ enlaces, onCrisis }: { enlaces: Enlace[]; onCrisis: () => void }) {
  const barra = useRef<HTMLDivElement>(null)
  const [suelta, setSuelta] = useState(false)

  useEffect(() => {
    const medir = () => setSuelta((barra.current?.offsetHeight ?? 0) > window.innerHeight / 4)
    const observador = new ResizeObserver(medir)
    if (barra.current) observador.observe(barra.current)
    window.addEventListener('resize', medir)
    return () => {
      observador.disconnect()
      window.removeEventListener('resize', medir)
    }
  }, [])

  return (
    <div ref={barra} className={`barra-inferior fondo-oscuro${suelta ? ' suelta' : ''}`}>
      <nav aria-label="Barra inferior">
        {enlaces.map((e) => (
          <a key={e.href} href={e.href} aria-current={e.actual ? 'page' : undefined}><Icono nombre={e.icono} />{e.texto}</a>
        ))}
      </nav>
      <button className="boton-crisis" onClick={onCrisis}><Icono nombre="corazon" />Ayuda en crisis</button>
    </div>
  )
}
