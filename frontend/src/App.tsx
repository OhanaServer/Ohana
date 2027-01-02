import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router'
import { crearCliente, type ClienteOhana } from './api/cliente'
import { pedir } from './api/pedir'
import { cerrarSesion, type Rol, type Sesion } from './api/sesion'
import { BarraAjustes } from './componentes/BarraAjustes'
import { Consentimiento } from './Consentimiento'
import { Directorio } from './Directorio'
import { Entrada } from './Entrada'
import { Espacio } from './Espacio'
import { Login } from './Login'
import { Crisis } from './crisis/Crisis'
import { FichaPautas, MisEstudiantes } from './docente/MisEstudiantes'
import { HistorialEstudiante } from './historial/HistorialEstudiante'
import { ImportarEstudiantes } from './importar/ImportarEstudiantes'
import { SubirInforme } from './informes/SubirInforme'
import { Historial, Recursos } from './Paginas'
import { Portada } from './Portada'
import type { Viaje } from './viaje'

type SesionActiva = { datos: Sesion; fin: AbortController; cliente: ClienteOhana }

const RUTAS: Record<Rol, string> = {
  DOCENTE: '/docente',
  DECE_INCLUSION: '/inclusion',
  REPRESENTANTE: '/familia',
}

const TITULOS: Record<string, string> = {
  '/': 'Ohana',
  '/entrada': '¿Cómo entras hoy? · Ohana',
  '/crisis': 'Estoy en una crisis · Ohana',
  '/recursos': 'Videos y juego para mi niño · Ohana',
  '/historial': 'Historial y pasaporte QR · Ohana',
  '/login': 'Inicia sesión · Ohana',
  '/docente': 'Espacio docente · Ohana',
  '/docente/estudiantes': 'Mis estudiantes · Ohana',
  '/inclusion': 'Espacio de Inclusión · Ohana',
  '/inclusion/importar': 'Importar estudiantes · Ohana',
  '/consentimiento': 'Permisos sobre los datos · Ohana',
  '/familia': 'Espacio familiar · Ohana',
}

export function App() {
  const { pathname, state } = useLocation()
  const viaje = (state ?? {}) as Viaje
  const anterior = useRef(pathname)
  const elegidoEnPortada = useRef('')
  // La sesión vive solo en memoria: al recargar o cerrar la pestaña, se pierde.
  const [activa, setActiva] = useState<SesionActiva | null>(null)
  const sesion = activa?.datos ?? null
  const [clientePublico] = useState(() => crearCliente({ obtenerToken: () => null }))
  const vigente = useRef<SesionActiva | null>(null)
  const [vencida, setVencida] = useState(false)
  // Página donde se cerró la sesión a mano: quien entre después no hereda lo que eligió la persona anterior.
  const [cerradaEn, setCerradaEn] = useState('')

  // Las escrituras sobreviven al cambio de pantalla, pero solo durante su sesión.
  const cambiarSesion = useCallback((nueva: SesionActiva | null) => {
    const anterior = vigente.current
    vigente.current = nueva
    anterior?.fin.abort()
    setActiva(nueva)
  }, [])

  /** La sesión venció o el servidor ya no la acepta. */
  const terminarSesion = useCallback(() => {
    cambiarSesion(null)
    setVencida(true)
  }, [cambiarSesion])

  useEffect(() => {
    if (!sesion) return
    const limite = Date.parse(sesion.vence)
    let espera = 0
    // Se revisa cada minuto y al volver a la pestaña, por si el equipo estuvo suspendido.
    const revisar = () => {
      clearTimeout(espera)
      if (vigente.current?.datos !== sesion) return
      const falta = limite - Date.now()
      if (falta > 0) {
        espera = window.setTimeout(revisar, Math.min(falta, 60_000))
        return
      }
      terminarSesion()
    }
    revisar()
    document.addEventListener('visibilitychange', revisar)
    return () => {
      clearTimeout(espera)
      document.removeEventListener('visibilitychange', revisar)
    }
  }, [sesion, terminarSesion])

  function entrar(nueva: Sesion) {
    const fin = new AbortController()
    const cliente = crearCliente({
      obtenerToken: () => {
        const actual = vigente.current?.datos
        // Al despertar la pestaña, el reintento puede adelantarse al reloj de vencimiento.
        if (actual && Date.parse(actual.vence) <= Date.now()) {
          terminarSesion()
          return null
        }
        return actual?.token ?? null
      },
      finSesion: fin.signal,
      onSesionTerminada: terminarSesion,
      // Inclusión pasa por pedir.ts, que en el modo de prueba responde con datos ficticios.
      ...(nueva.rol === 'DECE_INCLUSION' && { base: '', fetch: (ruta, opciones) => pedir(String(ruta).slice(1), opciones ?? {}) }),
    })
    setVencida(false)
    setCerradaEn('')
    cambiarSesion({ datos: nueva, fin, cliente })
  }

  function salir() {
    cambiarSesion(null)
    if (sesion) void cerrarSesion(sesion.token)
    setCerradaEn(pathname)
  }

  function elegir(id: string) {
    elegidoEnPortada.current = id
    history.scrollRestoration = 'manual'
  }

  function pedirSesion(datos: Viaje) {
    return <Navigate to="/login" replace state={cerradaEn === pathname ? null : { ...viaje, ...datos }} />
  }

  const botonSalir = <button className="boton secundario" onClick={salir}>Cerrar sesión</button>

  function espacio(rol: Rol) {
    if (!sesion) return pedirSesion({ elegido: rol })
    if (sesion.rol !== rol) return <Navigate to={RUTAS[sesion.rol]} replace state={{ elegido: rol } satisfies Viaje} />
    return <Espacio rol={rol} salir={botonSalir} />
  }

  function docente(pagina: 'lista' | 'ficha') {
    if (!activa || !sesion) return pedirSesion({ elegido: 'DOCENTE' })
    if (sesion.rol !== 'DOCENTE') return espacio('DOCENTE')
    return pagina === 'lista'
      ? <MisEstudiantes sesion={sesion} salir={botonSalir} onSesionTerminada={terminarSesion} />
      : <FichaPautas sesion={sesion} cliente={activa.cliente} salir={botonSalir} onSesionTerminada={terminarSesion} />
  }

  function inclusion(pagina: 'directorio' | 'importar' | 'historial' | 'informe') {
    // Sin sesión o con otro rol, no se abre ni pide datos.
    if (!activa || sesion?.rol !== 'DECE_INCLUSION') return espacio('DECE_INCLUSION')
    if (pagina === 'directorio') return <Directorio sesion={sesion} salir={botonSalir} onSesionTerminada={terminarSesion} />
    if (pagina === 'importar') return <ImportarEstudiantes cliente={activa.cliente} salir={botonSalir} />
    return pagina === 'historial'
      ? <HistorialEstudiante sesion={sesion} cliente={activa.cliente} salir={botonSalir} onSesionTerminada={terminarSesion} />
      : <SubirInforme sesion={sesion} cliente={activa.cliente} salir={botonSalir} onSesionTerminada={terminarSesion} />
  }

  function consentimiento() {
    if (!sesion) return pedirSesion({ elegido: 'REPRESENTANTE', destino: '/consentimiento' })
    // Los otros roles van a su propio espacio, con el mensaje que lo explica.
    if (sesion.rol !== 'REPRESENTANTE') return espacio('REPRESENTANTE')
    return <Consentimiento sesion={sesion} salir={botonSalir} onSesionTerminada={terminarSesion} />
  }

  useEffect(() => {
    const deEstudiante = /^\/inclusion\/estudiantes\/[^/]+\/(historial|informe)\/?$/.exec(pathname)?.[1]
    document.title = TITULOS[pathname] ?? (deEstudiante === 'historial' ? 'Historial ABC · Ohana' : deEstudiante === 'informe' ? 'Informe externo · Ohana' : pathname.startsWith('/docente/estudiantes/') ? 'Pautas de aula · Ohana' : 'Ohana')
    // Al cambiar de pantalla, la posición la decide esta página y no el navegador.
    if (pathname !== '/') history.scrollRestoration = 'manual'
    // Al cargar la página el foco no se mueve; solo al cambiar de pantalla.
    if (anterior.current === pathname) return
    if (anterior.current === '/login') {
      setVencida(false)
      setCerradaEn('')
    }
    anterior.current = pathname
    // Al volver a la portada, el foco regresa al acceso elegido. En las demás pantallas, va al título.
    const acceso = pathname === '/' ? document.getElementById(elegidoEnPortada.current) : null
    const objetivo = acceso ?? document.querySelector('h1')
    const mostrar = () => {
      if (!acceso) window.scrollTo({ top: 0, behavior: 'instant' })
      objetivo?.scrollIntoView({ block: acceso ? 'center' : 'nearest', behavior: 'instant' })
    }
    objetivo?.focus({ preventScroll: true })
    mostrar()
    let cuadro = requestAnimationFrame(() => {
      cuadro = requestAnimationFrame(() => {
        // Con Adelante y Atrás, el navegador puede haber movido la página después.
        mostrar()
        // Dentro de la portada, Atrás sigue funcionando con enlaces como "Cómo funciona".
        if (pathname === '/') history.scrollRestoration = 'auto'
      })
    })
    return () => cancelAnimationFrame(cuadro)
  }, [pathname])

  return (
    <>
      <a className="saltar" href="#contenido">Saltar al contenido</a>
      <BarraAjustes />
      <Routes>
        <Route path="/" element={<Portada onElegir={elegir} />} />
        <Route path="/entrada" element={<Entrada />} />
        <Route path="/crisis" element={<Crisis cliente={activa?.cliente ?? clientePublico} docente={sesion?.rol === 'DOCENTE'} vencida={vencida} />} />
        <Route path="/recursos" element={<Recursos />} />
        <Route path="/historial" element={sesion ? <Historial salir={botonSalir} /> : pedirSesion({ destino: '/historial' })} />
        <Route path="/login" element={sesion ? <Navigate to={viaje.destino === '/historial' || viaje.destino === '/consentimiento' ? viaje.destino : RUTAS[sesion.rol]} replace state={{ elegido: viaje.elegido } satisfies Viaje} /> : <Login vencida={vencida} onEntrar={entrar} />} />
        <Route path={RUTAS.DOCENTE} element={espacio('DOCENTE')} />
        <Route path="/docente/estudiantes" element={docente('lista')} />
        <Route path="/docente/estudiantes/:id" element={docente('ficha')} />
        <Route path={RUTAS.DECE_INCLUSION} element={inclusion('directorio')} />
        <Route path="/inclusion/importar" element={inclusion('importar')} />
        <Route path="/inclusion/estudiantes/:id/historial" element={inclusion('historial')} />
        <Route path="/inclusion/estudiantes/:id/informe" element={inclusion('informe')} />
        <Route path={RUTAS.REPRESENTANTE} element={espacio('REPRESENTANTE')} />
        <Route path="/consentimiento" element={consentimiento()} />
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
