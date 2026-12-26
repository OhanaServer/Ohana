import { useLayoutEffect, useState } from 'react'

const ESCALAS = [0.9, 1, 1.15, 1.3, 1.5, 2]
const NORMAL = 1
const CLAVE = 'ohana-ajustes-visuales'

type Ajustes = { calma: boolean; paso: number }

function leer(): Ajustes {
  try {
    const guardado = JSON.parse(localStorage.getItem(CLAVE) ?? '{}')
    return {
      calma: guardado.calma === true,
      paso: Number.isInteger(guardado.paso) && guardado.paso >= 0 && guardado.paso < ESCALAS.length ? guardado.paso : NORMAL,
    }
  } catch {
    return { calma: false, paso: NORMAL }
  }
}

/** Modo Calma y tamaño del texto (OH-14). Se recuerdan en este navegador. */
export function useAjustesVisuales() {
  const [ajustes, setAjustes] = useState(leer)
  const { calma, paso } = ajustes

  // Antes de pintar, para que Modo Calma no parpadee al cargar.
  useLayoutEffect(() => {
    const raiz = document.documentElement
    raiz.dataset.calma = calma ? 'si' : 'no'
    raiz.style.setProperty('--escala', String(ESCALAS[paso]))
    try {
      localStorage.setItem(CLAVE, JSON.stringify({ calma, paso }))
    } catch {
      // Sin almacenamiento, los ajustes duran hasta cerrar la página.
    }
  }, [calma, paso])

  const mover = (cambio: number) =>
    setAjustes((a) => ({
      ...a,
      paso: Math.min(ESCALAS.length - 1, Math.max(0, a.paso + cambio)),
    }))

  return {
    calma,
    porcentaje: Math.round(ESCALAS[paso] * 100),
    esMinimo: paso === 0,
    esMaximo: paso === ESCALAS.length - 1,
    alternarCalma: () => setAjustes((a) => ({ ...a, calma: !a.calma })),
    achicar: () => mover(-1),
    agrandar: () => mover(1),
  }
}
