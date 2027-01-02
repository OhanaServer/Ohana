import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { ClienteOhana, Recurso } from '../api/cliente'
import { Icono } from '../componentes/Icono'
import { MarcoEntrada } from '../componentes/MarcoEntrada'
import { CATALOGO_LOCAL, nombreTecnica } from './catalogo'
import { Reproductor } from './Reproductor'
import { TresToques } from './TresToques'
import { useFocoSeguro } from './useFocoSeguro'

/**
 * Modo silencioso de crisis (OH-20).
 * 1. La guía es local y no requiere sesión. Sin red, los MP4 dependen de su preparación en el dispositivo.
 * 2. Registro en tres toques: opcional, solo con sesión de docente.
 *    Se puede dictar en vez de tocar (OH-18); si la voz falla, siguen los tres toques.
 * 3. Si falla la red o termina la sesión, se avisa con texto y la ayuda sigue a la vista (OH-26).
 */
/** `espacio`: ruta del espacio de quien tiene la sesión abierta, o null sin sesión. */
type Props = { cliente: ClienteOhana; docente: boolean; espacio: string | null; vencida: boolean }

export function Crisis({ cliente, docente, espacio, vencida }: Props) {
  const [recursos, setRecursos] = useState<Recurso[]>(CATALOGO_LOCAL)
  const [sinServidor, setSinServidor] = useState(false)
  const { destino, zona } = useFocoSeguro<HTMLParagraphElement>()
  const [viendo, setViendo] = useState<Recurso | null>(null)

  // Si la sesión venció con el video abierto, el botón que lo abrió ya no existe: el foco va al aviso.
  const habiaVideo = useRef(false)
  useEffect(() => {
    if (!viendo && habiaVideo.current && document.activeElement === document.body) destino.current?.focus()
    habiaVideo.current = viendo !== null
  }, [viendo, destino])

  // Se muestra de inmediato la copia local. Si hay red, se cambia por la del servidor.
  useEffect(() => {
    const control = new AbortController()
    cliente.catalogo(control.signal)
      .then((c) => {
        if (control.signal.aborted) return
        setSinServidor(false)
        if (c.recursos.length > 0) setRecursos(c.recursos)
      })
      .catch(() => { if (!control.signal.aborted) setSinServidor(true) })
    return () => control.abort()
  }, [cliente])

  return (
    <MarcoEntrada accion={<Link className="enlace" to={espacio ?? '/'}><Icono nombre="volver" />{espacio ? 'Volver a mi espacio' : 'Volver al inicio'}</Link>}>
      <h1 tabIndex={-1}>Estoy en una crisis</h1>
      <p className="entrada-texto">Primero la calma. El registro puede esperar.</p>

      <section className="ayuda" aria-labelledby="ayuda-titulo">
        <h2 id="ayuda-titulo">Ayuda ahora</h2>
        <p className="ayuda-nota">Son pautas generales. Lo que funciona para cada estudiante lo define el equipo de Inclusión.</p>
        <div role="status">
          {sinServidor && <p className="crisis-aviso">No pudimos conectar con Ohana. Estas guías están en tu dispositivo y siguen disponibles. Algún video podría no abrirse.</p>}
        </div>
        <ul className="recursos">
          {recursos.map((r) => (
            <li key={r.tecnica} className="recurso">
              <h3>{nombreTecnica(r.tecnica)}</h3>
              <p><strong>Para ti:</strong> {r.guia}</p>
              <button type="button" className="boton" onClick={() => setViendo(r)}>Mostrar video al niño</button>
            </li>
          ))}
        </ul>
      </section>

      <div {...zona}>
        <div role="status">
          {vencida && !docente && (
            <p ref={destino} tabIndex={-1} className="crisis-aviso">
              Tu sesión terminó. Si no viste el mensaje de registro guardado, no pudimos confirmarlo. La ayuda sigue disponible arriba.
            </p>
          )}
        </div>
        {docente
          ? <TresToques cliente={cliente} viendoVideo={viendo !== null} onVerRecurso={(r) => setViendo({ tecnica: r.tecnica, video: r.video, guia: r.guia })} />
          : espacio
            ? <p className="entrada-texto">El registro lo hace el docente. La ayuda funciona igual sin registrar.</p>
            : <p className="entrada-texto">Para guardar un registro, <Link to="/login">inicia sesión como docente</Link>. La ayuda funciona igual sin registrar.</p>}
      </div>

      {viendo && <Reproductor recurso={viendo} onSalir={() => setViendo(null)} />}
    </MarcoEntrada>
  )
}
