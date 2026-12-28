import { useEffect, useRef, type FocusEvent } from 'react'

/**
 * El foco no se mueve cuando cambia un estado (OH-26). Solo hay una excepción: si el control
 * que tenía el foco desaparece, el navegador lo manda al inicio de la página y quien usa teclado
 * o lector de pantalla se pierde. En ese caso, y solo en ese, el foco pasa a `destino`.
 */
export function useFocoSeguro<T extends HTMLElement>() {
  const destino = useRef<T>(null)
  const dentro = useRef(false)

  // Después de cada cambio en pantalla. React no avisa con onBlur cuando él mismo retira el control.
  useEffect(() => {
    if (dentro.current && document.activeElement === document.body) destino.current?.focus()
  })

  return {
    destino,
    zona: {
      onFocus: () => { dentro.current = true },
      onBlur: (e: FocusEvent<HTMLElement>) => { dentro.current = e.currentTarget.contains(e.relatedTarget) },
    },
  }
}
