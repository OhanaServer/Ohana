import { useCallback, useEffect, useRef, useState } from 'react'
import { ErrorApi, nuevaClave, type ArchivoImportacion, type ClienteOhana, type VistaImportacion } from '../api/cliente'
import { aBase64, LIMITES } from '../informes/servicio'

/** formato, vacio, pesado e ilegible se detectan aquí. Los demás vienen de la respuesta. */
export type Fallo = 'formato' | 'vacio' | 'pesado' | 'ilegible' | 'contenido' | 'grande' | 'permiso' | 'conexion' | 'servidor'
export type Paso =
  | { tipo: 'elegir' }
  | { tipo: 'revisando' }
  /** alImportar: el servidor rechazó la importación. Si no, falló la vista previa. */
  | { tipo: 'fallo'; fallo: Fallo; alImportar: boolean }
  | { tipo: 'revisado'; vista: VistaImportacion; sinRed: boolean }
  | { tipo: 'importando'; vista: VistaImportacion }
  /** No se sabe si se importó. sinRed: el último reintento no llegó a enviarse. */
  | { tipo: 'incierto'; vista: VistaImportacion; fallo: Fallo; sinRed: boolean }
  /** 409 o 422: algo cambió después de la vista previa. */
  | { tipo: 'cambio' }
  | { tipo: 'terminado'; cantidad: number; reintento: boolean }

/** El contenido ya codificado y su clave: la vista previa, la importación y los reintentos envían lo mismo. */
type Lote = { archivo: ArchivoImportacion; clave: string }

export const soloRegistradas = (v: VistaImportacion) =>
  v.totalFilas > 0 && v.validas === 0 && v.errores.every((e) => e.codigo === 'YA_REGISTRADA')
export const sePuedeImportar = (v: VistaImportacion) => v.validas > 0 && v.invalidas === 0

function falloDe(e: unknown): Fallo {
  const { tipo, estado } = e instanceof ErrorApi ? e : new ErrorApi('servidor')
  if (estado === 413) return 'grande'
  if (tipo === 'datos-invalidos') return 'contenido'
  if (tipo === 'sin-permiso') return 'permiso'
  return tipo === 'sin-conexion' ? 'conexion' : 'servidor'
}
const esSinSesion = (e: unknown) => e instanceof ErrorApi && e.tipo === 'sin-sesion'

/** Solo mira el nombre y el tamaño: el contenido lo revisa el servidor. */
function revisar(archivo: File): ArchivoImportacion['formato'] | Fallo {
  const formato = /\.(csv|xlsx)$/i.exec(archivo.name)?.[1].toUpperCase()
  if (!formato) return 'formato'
  if (archivo.size === 0) return 'vacio'
  if (archivo.size > LIMITES.archivoBytes) return 'pesado'
  return formato as ArchivoImportacion['formato']
}

/**
 * Importación de estudiantes (OH-46). Nada se reintenta solo. El archivo vive en memoria y se borra al
 * cancelar, terminar, salir o cerrar sesión.
 */
export function useImportacion(cliente: ClienteOhana) {
  const [paso, setPaso] = useState<Paso>({ tipo: 'elegir' })
  const [nombre, setNombre] = useState('')
  // Algún envío quedó sin una respuesta clara. Dura hasta saber qué pasó o empezar con otro archivo.
  const [incierto, setIncierto] = useState(false)
  const lote = useRef<Lote | null>(null)
  const lectura = useRef<AbortController | null>(null)
  const turno = useRef(0) // solo cuenta la última operación
  const enviando = useRef(false)

  const soltar = useCallback(() => {
    turno.current++
    lectura.current?.abort()
    lectura.current = null
    lote.current = null
  }, [])
  // Al salir, una importación enviada sigue en el servidor, pero su respuesta ya no cuenta.
  useEffect(() => soltar, [soltar])

  async function previsualizar() {
    const actual = lote.current
    if (!actual) return
    lectura.current?.abort()
    const control = new AbortController()
    lectura.current = control
    const mio = ++turno.current
    setPaso({ tipo: 'revisando' })
    try {
      const vista = await cliente.previsualizarImportacion(actual.archivo, control.signal)
      if (mio !== turno.current) return
      // Ya están todos en el servidor: no queda nada por averiguar.
      if (soloRegistradas(vista)) setIncierto(false)
      setPaso({ tipo: 'revisado', vista, sinRed: false })
    } catch (e) {
      // Con 401, el cliente ya cerró la sesión y esta pantalla desaparece.
      if (mio !== turno.current || esSinSesion(e)) return
      setPaso({ tipo: 'fallo', fallo: falloDe(e), alImportar: false })
    }
  }

  async function elegir(archivo: File) {
    if (bloqueado) return
    soltar()
    const mio = turno.current
    setIncierto(false)
    setNombre(archivo.name)
    const formato = revisar(archivo)
    if (formato !== 'CSV' && formato !== 'XLSX') return setPaso({ tipo: 'fallo', fallo: formato, alImportar: false })
    setPaso({ tipo: 'revisando' })
    let contenidoBase64: string
    try {
      contenidoBase64 = aBase64(new Uint8Array(await archivo.arrayBuffer()))
    } catch {
      if (mio === turno.current) setPaso({ tipo: 'fallo', fallo: 'ilegible', alImportar: false })
      return
    }
    if (mio !== turno.current) return
    lote.current = { archivo: { formato, contenidoBase64 }, clave: nuevaClave() }
    await previsualizar()
  }

  async function importar() {
    const actual = lote.current
    if (!actual || enviando.current || (paso.tipo !== 'revisado' && paso.tipo !== 'incierto') || !sePuedeImportar(paso.vista)) return
    const { vista } = paso
    // Sin red no se llega a enviar, así que se puede afirmar.
    if (navigator.onLine === false) return setPaso({ ...paso, sinRed: true })
    const mio = ++turno.current
    enviando.current = true
    setPaso({ tipo: 'importando', vista })
    try {
      const r = await cliente.confirmarImportacion(actual.archivo, actual.clave)
      if (mio !== turno.current) return
      soltar()
      setIncierto(false)
      // En un reintento, aceptados es 0 y la cantidad real está en yaRegistrados.
      setPaso({ tipo: 'terminado', cantidad: r.reintento ? r.yaRegistrados : r.aceptados, reintento: r.reintento })
    } catch (e) {
      if (mio !== turno.current || esSinSesion(e)) return
      const fallo = falloDe(e)
      if (e instanceof ErrorApi && (e.estado === 409 || e.estado === 422)) return setPaso({ tipo: 'cambio' })
      if (fallo === 'conexion' || fallo === 'servidor') setIncierto(true)
      // Un rechazo de ahora no prueba que un envío anterior sin respuesta no se importó.
      else if (!incierto) {
        soltar()
        return setPaso({ tipo: 'fallo', fallo, alImportar: true })
      }
      setPaso({ tipo: 'incierto', vista, fallo, sinRed: false })
    } finally {
      enviando.current = false
    }
  }

  // Mientras no se sepa qué pasó, la clave y el archivo no se pueden descartar desde la pantalla.
  const bloqueado = paso.tipo === 'importando' || (incierto && paso.tipo !== 'revisado')

  function cancelar() {
    if (bloqueado) return
    soltar()
    setIncierto(false)
    setNombre('')
    setPaso({ tipo: 'elegir' })
  }

  return {
    paso,
    nombre,
    incierto,
    bloqueado,
    /** Salir ahora dejaría una importación en curso o sin saber si se hizo. */
    enRiesgo: incierto || paso.tipo === 'importando',
    elegir,
    previsualizar,
    importar,
    cancelar,
  }
}
