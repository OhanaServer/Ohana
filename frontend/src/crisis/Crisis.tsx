import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { ClienteOhana, Recurso } from '../api/cliente'
import { Icono } from '../componentes/Icono'
import { MarcoEntrada } from '../componentes/MarcoEntrada'
import { CATALOGO_LOCAL, nombreTecnica } from './catalogo'
import { Reproductor } from './Reproductor'
import { TresToques } from './TresToques'

/**
 * Modo silencioso de crisis (OH-20).
 * 1. La guía es local y no requiere sesión. Sin red, los MP4 dependen de su preparación en el dispositivo.
 * 2. Registro en tres toques: opcional, solo con sesión de docente.
 */
export function Crisis({ cliente, docente }: { cliente: ClienteOhana; docente: boolean }) {
  const [recursos, setRecursos] = useState<Recurso[]>(CATALOGO_LOCAL)
  const [viendo, setViendo] = useState<Recurso | null>(null)

  // Se muestra de inmediato la copia local. Si hay red, se cambia por la del servidor.
  useEffect(() => {
    const control = new AbortController()
    cliente.catalogo(control.signal)
      .then((c) => { if (c.recursos.length > 0) setRecursos(c.recursos) })
      .catch(() => {})
    return () => control.abort()
  }, [cliente])

  return (
    <MarcoEntrada accion={<Link className="enlace" to={docente ? '/docente' : '/'}><Icono nombre="volver" />{docente ? 'Volver a mi espacio' : 'Volver al inicio'}</Link>}>
      <h1 tabIndex={-1}>Estoy en una crisis</h1>
      <p className="entrada-texto">Primero la calma. El registro puede esperar.</p>

      <section className="ayuda" aria-labelledby="ayuda-titulo">
        <h2 id="ayuda-titulo">Ayuda ahora</h2>
        <p className="ayuda-nota">Son pautas generales. Lo que funciona para cada estudiante lo define el equipo de Inclusión.</p>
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

      {docente
        ? <TresToques cliente={cliente} onVerRecurso={(r) => setViendo({ tecnica: r.tecnica, video: r.video, guia: r.guia })} />
        : <p className="entrada-texto">Para guardar un registro, <Link to="/login">inicia sesión como docente</Link>. La ayuda funciona igual sin registrar.</p>}

      {viendo && <Reproductor recurso={viendo} onSalir={() => setViendo(null)} />}
    </MarcoEntrada>
  )
}
