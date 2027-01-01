import { useCallback, useEffect, useRef, useState } from 'react'
import { ErrorApi, type ClienteOhana } from '../api/cliente'
import { comprobarPermiso, FALLOS_PERMISO } from './permiso'
import { aBase64 } from './servicio'

/**
 * pendiente: el servidor no lo tiene, o avisó que no podía guardarlo. incierto: se envió y no llegó la respuesta.
 * ausente: además se comprobó y no está en la lista. rechazado: el servidor no acepta estos bytes.
 */
export type EstadoArchivo = 'pendiente' | 'enviando' | 'guardado' | 'incierto' | 'ausente' | 'rechazado'
export type Via = 'pdf' | 'propio'
export type Archivo = {
  via: Via
  nombre: string
  /** Los mismos bytes en la vista previa y en cada intento. null: ya se guardó y se borraron de la página. */
  bytes: Uint8Array<ArrayBuffer> | null
  sha256: string
  estado: EstadoArchivo
  motivo: string
}

const INCIERTO = 'No llegó la respuesta del servidor. No sabemos si se guardó.'
const AUSENTE = 'No aparece en la lista del servidor, pero podría llegar en un momento. Si lo envías otra vez, podría quedar duplicado.'
const YA_ESTABA = 'Ya estaba guardado. No se envió otra vez.'
const SIN_ENVIAR = 'No hay conexión. Todavía no se envió.'

/** Qué pasó con un archivo que se envió, según la respuesta. Lo que no es un rechazo claro queda incierto. */
function resultado(e: unknown): Pick<Archivo, 'estado' | 'motivo'> {
  const { tipo, estado } = e instanceof ErrorApi ? e : new ErrorApi('servidor')
  if (estado === 413) return { estado: 'rechazado', motivo: 'El servidor dice que este archivo pesa demasiado.' }
  if (tipo === 'datos-invalidos') return { estado: 'rechazado', motivo: 'El servidor no aceptó este archivo. Usa otra copia.' }
  if (estado === 503) return { estado: 'pendiente', motivo: 'El servicio de documentos no está disponible ahora. Vuelve a intentarlo en un momento.' }
  return { estado: 'incierto', motivo: INCIERTO }
}

function falloLista(e: unknown, enviado: boolean) {
  const tipo = e instanceof ErrorApi ? e.tipo : 'servidor'
  const causa = tipo === 'sin-conexion' ? 'No hay conexión para comprobar la lista del servidor.'
 : 'No pudimos comprobar la lista del servidor.'
  return `${causa} Para no duplicarlo, ${enviado ? 'no se envió otra vez' : 'todavía no se envió'}.`
}

/**
 * Envío de los archivos confirmados (OH-41). La ruta no tiene borrado ni clave contra duplicados: nada se
 * reintenta solo, y antes de cada envío o reintento se busca el sha256 en la lista del servidor.
 * El permiso se comprueba antes de pedir esa lista y antes de cada archivo. onSinPermiso recibe los que quedaron sin confirmar.
 */
export function useEnvio(cliente: ClienteOhana, estudianteId: string, onGuardado: (via: Via) => void, onSinPermiso: (inciertos: Via[]) => void) {
  const [archivos, setArchivos] = useState<Archivo[]>([])
  const [ocupado, setOcupado] = useState<'' | 'enviando' | 'comprobando'>('')
  const [sinComprobar, setSinComprobar] = useState(false)
  const lista = useRef<Archivo[]>([])
  const trabajo = useRef<AbortController | null>(null)
  const avisar = useRef({ onGuardado, onSinPermiso })

  useEffect(() => { avisar.current = { onGuardado, onSinPermiso } })

  const poner = useCallback((nuevos: Archivo[]) => {
    lista.current = nuevos
    setArchivos(nuevos)
  }, [])

  // Al salir o cambiar de estudiante se cancela el envío y su respuesta ya no cuenta.
  useEffect(() => () => {
    trabajo.current?.abort()
    lista.current = []
  }, [])

  function cambiar(via: Via, datos: Partial<Archivo>) {
    poner(lista.current.map((a) => a.via === via ? { ...a, ...datos } : a))
  }

  function guardado(via: Via, motivo = '') {
    cambiar(via, { estado: 'guardado', motivo, bytes: null })
    avisar.current.onGuardado(via)
  }

  const sinGuardar = () => lista.current.filter((a) => a.estado !== 'guardado' && a.estado !== 'rechazado')
  const dudoso = (a: Archivo) => a.estado === 'incierto' || a.estado === 'ausente'

  const sinPermiso = () => avisar.current.onSinPermiso(sinGuardar().filter(dudoso).map((a) => a.via))
  const esSinPermiso = (e: unknown) => e instanceof ErrorApi && e.tipo === 'sin-permiso'

  /**
   * Justo antes de pedir la lista y de enviar cada archivo. Si no se puede comprobar, no se sigue.
   * Sin la lista recién consultada no se puede decir que un archivo no aparece: queda incierto.
   */
  async function autorizado(senal: AbortSignal, listaConsultada: boolean): Promise<boolean> {
    const permiso = await comprobarPermiso(cliente, estudianteId, senal)
    if (senal.aborted || permiso === 'sesion') return false
    if (permiso === 'permitido') return true
    if (permiso === 'retirado') sinPermiso()
    else {
      for (const a of sinGuardar()) {
        if (!dudoso(a)) cambiar(a.via, { motivo: `${FALLOS_PERMISO[permiso]} Todavía no se envió.` })
        else if (listaConsultada) cambiar(a.via, { motivo: `${FALLOS_PERMISO[permiso]} No se envió otra vez. ${AUSENTE}` })
        else cambiar(a.via, { estado: 'incierto', motivo: `${INCIERTO} ${FALLOS_PERMISO[permiso]} No se envió otra vez.` })
      }
      setSinComprobar(true)
    }
    return false
  }

  /** Busca en el servidor lo que falta. Devuelve false si no se pudo consultar: entonces no se puede reenviar. */
  async function consultar(senal: AbortSignal): Promise<boolean> {
    if (!(await autorizado(senal, false))) return false
    try {
      const documentos = await cliente.documentos(estudianteId, senal)
      if (senal.aborted) return false
      for (const a of sinGuardar()) {
        if (documentos.some((d) => d.sha256 === a.sha256)) guardado(a.via, dudoso(a) ? '' : YA_ESTABA)
        else if (dudoso(a)) cambiar(a.via, { estado: 'ausente', motivo: AUSENTE })
      }
      return true
    } catch (e) {
      if (senal.aborted || (e instanceof ErrorApi && e.tipo === 'sin-sesion')) return false
      if (esSinPermiso(e)) {
        sinPermiso()
        return false
      }
      for (const a of sinGuardar()) cambiar(a.via, { estado: dudoso(a) ? 'incierto' : 'pendiente', motivo: `${dudoso(a) ? `${INCIERTO} ` : ''}${falloLista(e, dudoso(a))}` })
      setSinComprobar(true)
      return false
    }
  }

  /** Primero busca lo que ya está guardado. Si no se puede saber, no envía nada. */
  async function subir(senal: AbortSignal) {
    if (navigator.onLine !== false || sinGuardar().some(dudoso)) {
      if (!(await consultar(senal))) return
    }
    for (const a of sinGuardar()) {
      const antes = dudoso(a)
      // Sin red no se llega a enviar, así que se puede afirmar.
      if (navigator.onLine === false) {
        for (const p of sinGuardar()) if (!dudoso(p)) cambiar(p.via, { motivo: SIN_ENVIAR })
        return
      }
      if (!(await autorizado(senal, true))) return
      cambiar(a.via, { estado: 'enviando', motivo: '' })
      try {
        const documento = await cliente.subirDocumento(estudianteId, aBase64(a.bytes!), senal)
        if (senal.aborted) return
        if (documento.sha256 !== a.sha256) throw new ErrorApi('servidor')
        guardado(a.via)
      } catch (e) {
        // Con 401, el cliente ya cerró la sesión y esta pantalla desaparece.
        if (senal.aborted || (e instanceof ErrorApi && e.tipo === 'sin-sesion')) return
        if (esSinPermiso(e)) {
          cambiar(a.via, { estado: antes ? 'incierto' : 'rechazado' })
          return sinPermiso()
        }
        const r = resultado(e)
        // Un envío anterior quedó sin respuesta: un rechazo de ahora no prueba que aquel no se guardó.
        cambiar(a.via, antes && r.estado !== 'incierto' ? { estado: 'incierto', motivo: `${r.motivo} ${INCIERTO}` } : r)
        // Si el problema es de este archivo se sigue con el otro. Si no, le pasaría lo mismo.
        if (r.estado !== 'rechazado') return
      }
    }
  }

  /** Una sola operación a la vez, aunque se pulse varias veces. */
  async function ocupar(en: 'enviando' | 'comprobando', operacion: (senal: AbortSignal) => Promise<unknown>) {
    if (trabajo.current) return
    const control = new AbortController()
    trabajo.current = control
    setOcupado(en)
    setSinComprobar(false)
    await operacion(control.signal)
    if (control.signal.aborted) return
    trabajo.current = null
    setOcupado('')
  }

  return {
    archivos,
    ocupado,
    /** La última consulta falló y por eso no se envió. */
    sinComprobar,
    preparar: poner,
    enviar: () => ocupar('enviando', subir),
    comprobar: () => ocupar('comprobando', consultar),
  }
}
