import { useAjustesVisuales } from './useAjustesVisuales'

export function BarraAjustes() {
  const a = useAjustesVisuales()
  return (
    <div className="ajustes" role="group" aria-label="Ajustes de lectura">
      <div className="ancho ajustes-fila">
        <button className="interruptor" role="switch" aria-checked={a.calma} onClick={a.alternarCalma}>
          <span className="riel" aria-hidden="true" />
          Modo Calma
        </button>
        <button className="ajuste" aria-label="Texto más pequeño" aria-disabled={a.esMinimo} onClick={a.achicar}>
          A−
        </button>
        <button className="ajuste" aria-label="Texto más grande" aria-disabled={a.esMaximo} onClick={a.agrandar}>
          A+
        </button>
        <span role="status">Texto al {a.porcentaje} %</span>
      </div>
    </div>
  )
}
