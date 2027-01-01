import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { ErrorApi, type ClienteOhana } from '../api/cliente'
import { Icono } from '../componentes/Icono'
import { SEGUNDOS_VOZ } from '../docente/pcm'
import { useDictado, type EstadoDictado } from '../docente/useDictado'
import { SIMULACION } from './servicio'

const SEGUIR = 'Puedes escribir el resumen. Lo que ya elegiste sigue aquí.'
const AVISOS: Partial<Record<EstadoDictado, string>> = {
  pidiendo: 'Esperando el permiso del micrófono…',
  escuchando: 'Micrófono encendido.',
  procesando: 'Pasando tu voz a texto…',
  listo: 'Listo. Revisa y corrige el texto en el resumen. Puedes dictar otra vez.',
  cancelado: 'Dictado cancelado. El audio se borró.',
}
const FALLOS: Partial<Record<EstadoDictado, string>> = {
  denegado: `No hay permiso para usar el micrófono. Puedes darlo en los ajustes del navegador. ${SEGUIR}`,
  'sin-microfono': `No encontramos un micrófono en este equipo. ${SEGUIR}`,
  'no-entendido': `No se entendió lo que dijiste. Inténtalo otra vez. ${SEGUIR}`,
  'no-disponible': `El dictado no está disponible ahora. ${SEGUIR}`,
}

type Props = {
  cliente: ClienteOhana
  estudianteId: string
  texto: string
  onTexto: Dispatch<SetStateAction<string>>
  onPendiente: (pendiente: boolean) => void
  /** El servidor no permite dictar sobre este estudiante. */
  bloqueada: boolean
  onSinPermiso: () => void
}

/** Resumen del adulto, escrito o dictado. Cada dictado agrega texto que se puede corregir. */
export function ResumenVoz({ cliente, estudianteId, texto, onTexto, onPendiente, bloqueada, onSinPermiso }: Props) {
  const id = useId()
  const [soloMiVoz, setSoloMiVoz] = useState(false)
  const { estado, iniciar, terminar, cancelar } = useDictado<string>({
    transcribir: (pcm, senal) => cliente.dictar(estudianteId, pcm, senal),
    alResultado: (nuevo) => onTexto((antes) => (antes.trim() ? `${antes.trimEnd()} ${nuevo}` : nuevo)),
    alError: (e) => {
      // Con 401, el cliente ya cierra la sesión.
      if (e instanceof ErrorApi && e.tipo === 'sin-permiso') onSinPermiso()
      return e instanceof ErrorApi && (e.tipo === 'sin-permiso' || e.tipo === 'sin-sesion')
    },
  })
  const resumen = useRef<HTMLTextAreaElement>(null)
  const botonTerminar = useRef<HTMLButtonElement>(null)
  const avisar = useRef(onPendiente)
  const escuchando = estado === 'escuchando'
  const abierto = estado === 'pidiendo' || escuchando || estado === 'procesando'
  const antes = useRef(false)

  useEffect(() => { avisar.current = onPendiente })
  useEffect(() => avisar.current(abierto), [abierto])
  // El foco pasa a "Terminar dictado" y, al acabar, al resumen para corregirlo.
  useEffect(() => { if (escuchando) botonTerminar.current?.focus() }, [escuchando])
  useEffect(() => {
    if (antes.current && !abierto) resumen.current?.focus()
    antes.current = abierto
  }, [abierto])
  // Con la página oculta, el micrófono no queda encendido.
  const conMicrofono = estado === 'pidiendo' || escuchando
  useEffect(() => {
    if (!conMicrofono) return
    const ocultar = () => { if (document.hidden) cancelar() }
    document.addEventListener('visibilitychange', ocultar)
    return () => document.removeEventListener('visibilitychange', ocultar)
  }, [conMicrofono, cancelar])

  function empezar() {
    if (!soloMiVoz || abierto || bloqueada) return
    setSoloMiVoz(false) // se confirma antes de cada dictado
    void iniciar('resumen')
  }

  const fallo = bloqueada ? `No tienes permiso para dictar sobre este estudiante. ${SEGUIR}` : FALLOS[estado]
  return (
    <section className="permiso" aria-labelledby="via-resumen">
      <h2 id="via-resumen">Resumen</h2>
      <div className="campo">
        <label htmlFor={id}>Resumen del informe</label>
        <p id={`${id}-ayuda`}>Escribe lo más útil para apoyar en la escuela. No pongas nombres reales.</p>
        {/* Sin corrector: algunos navegadores envían el texto a otra empresa para revisarlo. */}
        <textarea ref={resumen} id={id} rows={5} value={texto} autoComplete="off" spellCheck={false} aria-describedby={`${id}-ayuda`} onChange={(e) => onTexto(e.target.value)} />
      </div>

      <h3>O díctalo</h3>
      <p>Graba solo tu voz, <strong>nunca la de niñas o niños</strong>. Cada dictado dura hasta {SEGUNDOS_VOZ} segundos y se agrega al resumen. El audio se borra al pasarlo a texto.</p>
      {SIMULACION && <p>En el modo de prueba, tu audio no se envía y el texto es un ejemplo.</p>}
      {!abierto && !bloqueada && (
        <>
          <label className="informe-casilla">
            <input type="checkbox" checked={soloMiVoz} onChange={(e) => setSoloMiVoz(e.target.checked)} />
            <span>Estoy sin niñas ni niños cerca y se grabará solo mi voz.</span>
          </label>
          <button type="button" className="boton secundario" aria-disabled={!soloMiVoz} onClick={empezar}>Dictar</button>
        </>
      )}
      <p role="status">{AVISOS[estado]}</p>
      <div role="alert">{fallo && <p className="login-error"><Icono nombre="alerta" /><span>{fallo}</span></p>}</div>
      {escuchando ? (
        <div className="grabando" role="group" aria-label="Dictado en curso">
          <p><strong>Grabando tu voz</strong>, hasta {SEGUNDOS_VOZ} segundos</p>
          <button ref={botonTerminar} type="button" className="boton secundario" onClick={terminar}>Terminar dictado</button>
          <button type="button" className="boton secundario" onClick={() => cancelar()}>Cancelar dictado</button>
        </div>
      ) : abierto && <button type="button" className="boton secundario" onClick={() => cancelar()}>Cancelar dictado</button>}
    </section>
  )
}
