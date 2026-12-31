import { useEffect, useRef, useState } from 'react'
import { ErrorApi, type ClienteOhana, type DiacValidado, type ValidacionDiac } from '../api/cliente'
import type { Estudiante } from '../api/directorio'
import { Icono } from '../componentes/Icono'
import { Pregunta } from './Pregunta'

export type EstadoAprobacion = 'no' | 'confirmando' | 'enviando'

type Props = {
  cliente: ClienteOhana
  estudiante: Estudiante
  datos: Omit<ValidacionDiac, 'aprobado'>
  estado: EstadoAprobacion
  onEstado: (estado: EstadoAprobacion) => void
  /** Hay campos vacíos o demasiado largos. */
  invalido: boolean
  bloqueado: boolean
  /** Un envío anterior quedó sin confirmar. */
  incierta: boolean
  onIncierta: () => void
  onValidado: (diac: DiacValidado) => void
  onSinPermiso: () => Promise<void>
}

/**
 * Aprobación humana del DIAC. Cada envío crea otra versión y la ruta no tiene clave para evitar repetidos:
 * nunca se reintenta solo. Si se pierde la respuesta, se dice y la persona decide.
 */
export function Aprobacion({ cliente, estudiante, datos, estado, onEstado, invalido, bloqueado, incierta, onIncierta, onValidado, onSinPermiso }: Props) {
  const [error, setError] = useState('')
  const enviando = useRef(false)
  const vigente = useRef(true)
  useEffect(() => {
    vigente.current = true
    return () => { vigente.current = false }
  }, [])

  function pedirConfirmacion() {
    if (bloqueado || estado !== 'no') return
    if (invalido) return setError('Revisa los campos marcados antes de aprobar.')
    setError('')
    onEstado('confirmando')
  }

  async function enviar() {
    if (enviando.current) return
    // Sin red no se llega a enviar, así que se puede afirmar que no se aprobó.
    if (navigator.onLine === false) {
      onEstado('no')
      return setError('No hay conexión. Este envío no salió y tus correcciones siguen aquí.')
    }
    enviando.current = true
    onEstado('enviando')
    try {
      // Salir de la página no cancela el envío, pero su respuesta ya no se muestra.
      const validado = await cliente.validarDiac(estudiante.id, { ...datos, aprobado: true })
      if (vigente.current) onValidado(validado)
    } catch (e) {
      if (!vigente.current) return
      const tipo = e instanceof ErrorApi ? e.tipo : 'servidor'
      if (tipo === 'sin-permiso') await onSinPermiso()
      else if (tipo === 'datos-invalidos') setError('El servidor no aceptó los campos y este envío no se aprobó. Revísalos e inténtalo de nuevo.')
      else if (tipo === 'no-encontrado') setError('No encontramos ese expediente del estudiante. Este envío no se aprobó.')
      else if (tipo !== 'sin-sesion') onIncierta()
    } finally {
      enviando.current = false
      if (vigente.current) onEstado('no')
    }
  }

  return (
    <>
      <button type="button" className="boton" aria-disabled={bloqueado || estado !== 'no'} onClick={pedirConfirmacion}>
        {incierta ? 'Aprobar otra vez' : 'Aprobar DIAC'}
      </button>
      {estado === 'confirmando' && (
        <Pregunta titulo={`¿Aprobar el DIAC de ${estudiante.alias}, grado ${datos.grado}?`} si="Sí, aprobar" no="Seguir revisando" onSi={() => void enviar()} onNo={() => onEstado('no')}>
          <p>Confirmas que revisaste los cuatro campos. Se guardará una versión nueva en el expediente de {estudiante.alias}.</p>
          {incierta && <p><strong>El envío anterior quedó sin confirmar. Si se guardó, esta será otra versión.</strong></p>}
        </Pregunta>
      )}
      <p role="status">{estado === 'enviando' && 'Enviando la aprobación. No salgas de esta página hasta ver la respuesta.'}</p>
      <div role="alert">{error && <p className="login-error"><Icono nombre="alerta" /><span>{error}</span></p>}</div>
    </>
  )
}
