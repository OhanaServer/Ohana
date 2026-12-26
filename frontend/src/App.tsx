import { useEffect, useRef } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router'
import { BarraAjustes } from './componentes/BarraAjustes'
import { Entrada } from './Entrada'
import { Portada } from './Portada'

const TITULOS: Record<string, string> = {
  '/': 'Ohana',
  '/entrada': '¿Cómo entras hoy? · Ohana',
}

export function App() {
  const { pathname } = useLocation()
  const anterior = useRef(pathname)

  useEffect(() => {
    document.title = TITULOS[pathname] ?? 'Ohana'
    // Al cargar la página el foco no se mueve; solo al cambiar de pantalla.
    if (anterior.current === pathname) return
    anterior.current = pathname
    const titulo = document.querySelector('h1')
    const mostrarTitulo = () => {
      window.scrollTo({ top: 0, behavior: 'instant' })
      titulo?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    }
    titulo?.focus({ preventScroll: true })
    mostrarTitulo()
    // Con el botón Atrás, el navegador puede recuperar después la posición anterior.
    const cuadro = requestAnimationFrame(() => requestAnimationFrame(mostrarTitulo))
    return () => cancelAnimationFrame(cuadro)
  }, [pathname])

  return (
    <>
      <a className="saltar" href="#contenido">Saltar al contenido</a>
      <BarraAjustes />
      <Routes>
        <Route path="/" element={<Portada />} />
        <Route path="/entrada" element={<Entrada />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <footer>
        <div className="ancho">
          <p>Ohana ofrece orientación educativa y apoyo visual. No realiza diagnósticos ni sustituye una evaluación profesional.</p>
          <p>Ohana · Proyecto de la Universidad Central del Ecuador · Prototipo con datos ficticios</p>
        </div>
      </footer>
    </>
  )
}
