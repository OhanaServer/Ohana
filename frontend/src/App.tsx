import { useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router'
import { cerrarSesion, type Rol, type Sesion } from './api/sesion'
import { BarraAjustes } from './componentes/BarraAjustes'
import { Entrada } from './Entrada'
import { Espacio } from './Espacio'
import { Login } from './Login'
import { Portada } from './Portada'

const RUTAS: Record<Rol, string> = {
  DOCENTE: '/docente',
  DECE_INCLUSION: '/inclusion',
  REPRESENTANTE: '/familia',
}

const TITULOS: Record<string, string> = {
  '/': 'Ohana',
  '/entrada': '¿Cómo entras hoy? · Ohana',
  '/login': 'Inicia sesión · Ohana',
  '/docente': 'Espacio docente · Ohana',
  '/inclusion': 'Espacio de Inclusión · Ohana',
  '/familia': 'Espacio familiar · Ohana',
}

export function App() {
  const { pathname } = useLocation()
  const anterior = useRef(pathname)
  // La sesión vive solo en memoria: al recargar o cerrar la pestaña, se pierde.
  const [sesion, setSesion] = useState<Sesion | null>(null)
  const [vencida, setVencida] = useState(false)

  useEffect(() => {
    if (!sesion) return
    const limite = Date.parse(sesion.vence)
    let espera = 0
    // Se revisa cada minuto y al volver a la pestaña, por si el equipo estuvo suspendido.
    const revisar = () => {
      clearTimeout(espera)
      const falta = limite - Date.now()
      if (falta > 0) {
        espera = window.setTimeout(revisar, Math.min(falta, 60_000))
        return
      }
      setVencida(true)
      setSesion(null)
    }
    revisar()
    document.addEventListener('visibilitychange', revisar)
    return () => {
      clearTimeout(espera)
      document.removeEventListener('visibilitychange', revisar)
    }
  }, [sesion])

  function entrar(nueva: Sesion) {
    setVencida(false)
    setSesion(nueva)
  }

  function salir() {
    if (sesion) void cerrarSesion(sesion.token)
    setSesion(null)
  }

  function espacio(rol: Rol) {
    if (!sesion) return <Navigate to="/login" replace />
    if (sesion.rol !== rol) return <Navigate to={RUTAS[sesion.rol]} replace />
    return <Espacio rol={rol} onCerrar={salir} />
  }

  useEffect(() => {
    document.title = TITULOS[pathname] ?? 'Ohana'
    // Al cargar la página el foco no se mueve; solo al cambiar de pantalla.
    if (anterior.current === pathname) return
    if (anterior.current === '/login') setVencida(false)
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
        <Route path="/login" element={sesion ? <Navigate to={RUTAS[sesion.rol]} replace /> : <Login vencida={vencida} onEntrar={entrar} />} />
        <Route path={RUTAS.DOCENTE} element={espacio('DOCENTE')} />
        <Route path={RUTAS.DECE_INCLUSION} element={espacio('DECE_INCLUSION')} />
        <Route path={RUTAS.REPRESENTANTE} element={espacio('REPRESENTANTE')} />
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
