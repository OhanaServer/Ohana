import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { leerAviso, leerNinos, type Aviso, type Fallo, type Finalidad, type Nino } from './api/consentimiento'
import { Icono } from './componentes/Icono'
import { MarcoEntrada } from './componentes/MarcoEntrada'

const FALLOS: Record<Fallo, string> = {
  conexion: 'No hay conexión con Ohana. Revisa tu internet y vuelve a intentarlo.',
  sesion: 'Tu sesión ya no es válida. Cierra sesión y vuelve a entrar.',
  servidor: 'Ohana no pudo responder. Vuelve a intentarlo en un momento.',
}

const OPCIONALES: { finalidad: Exclude<Finalidad, 'REGISTRO_ABC'>; titulo: string }[] = [
  { finalidad: 'INTERVENCION', titulo: 'Apoyo en la escuela' },
  { finalidad: 'HISTORIAL', titulo: 'Ver el historial' },
]

type Decision = 'ACEPTAR' | 'RECHAZAR'
type Datos = { aviso: Aviso | Fallo; ninos: Nino[] | Fallo }

/** OH-30, paso 1: solo la pantalla. Las decisiones no se envían a POST /consentimientos todavía. */
export function Consentimiento({ token, salir }: { token: string; salir: ReactNode }) {
  const [datos, setDatos] = useState<Datos | null>(null)
  const [intento, setIntento] = useState(0)
  const resultado = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const control = new AbortController()
    void Promise.all([leerAviso(control.signal), leerNinos(token, control.signal)]).then(([aviso, ninos]) => {
      if (!control.signal.aborted) setDatos({ aviso, ninos })
    })
    return () => control.abort()
  }, [token, intento])

  function reintentar() {
    // El botón desaparece al cargar: el foco pasa a la zona donde saldrá el resultado.
    resultado.current?.focus()
    setDatos(null)
    setIntento(intento + 1)
  }

  const fallo = (que: string, motivo: Fallo) => (
    <div role="alert" className="login-error">
      <Icono nombre="alerta" /><span>{que} {FALLOS[motivo]}</span>
      {motivo !== 'sesion' && <button className="boton secundario" onClick={reintentar}>Reintentar</button>}
    </div>
  )

  return (
    <MarcoEntrada institucion accion={<><Link className="enlace" to="/familia"><Icono nombre="volver" />Volver al Espacio familiar</Link>{salir}</>}>
      <h1 tabIndex={-1}>Permisos sobre los datos</h1>
      <p className="nota">Esta página es una prueba: lo que elijas todavía no se guarda.</p>

      <p role="status">{datos ? '' : 'Cargando el aviso…'}</p>

      <div className="permisos" ref={resultado} tabIndex={-1} role="group" aria-label="Aviso y permisos">
        {datos && (typeof datos.aviso === 'string'
          ? fallo('No pudimos mostrar el aviso, por eso no puedes aceptar permisos ahora.', datos.aviso)
          : <Permisos aviso={datos.aviso} ninos={typeof datos.ninos === 'string' ? [] : datos.ninos}
              falloNinos={typeof datos.ninos === 'string' ? fallo('No pudimos cargar a los niños de tu cuenta.', datos.ninos) : null} />)}

        <div className="permiso">
          <h2>Ayuda en una crisis</h2>
          <p>Puedes usarla siempre, aunque rechaces todos los permisos.</p>
          <Link className="boton-crisis" to="/crisis">Abrir la ayuda</Link>
        </div>
      </div>
    </MarcoEntrada>
  )
}

function Permisos({ aviso, ninos, falloNinos }: { aviso: Aviso; ninos: Nino[]; falloNinos: ReactNode }) {
  // Con un solo niño no hay nada que elegir. Con varios, ninguno empieza marcado.
  const [elegido, setElegido] = useState(ninos.length === 1 ? ninos[0].id : '')
  const [decisiones, setDecisiones] = useState<Record<string, Decision>>({})
  const [falta, setFalta] = useState(false)
  const primero = useRef<HTMLInputElement>(null)
  const nino = ninos.find((n) => n.id === elegido)
  const decision = nino && decisiones[nino.id]

  function decidir(nueva: Decision) {
    if (nino) setDecisiones({ ...decisiones, [nino.id]: nueva })
    else {
      setFalta(true)
      primero.current?.focus()
    }
  }

  return (
    <>
      <div className="permiso">
        <h2>Qué hace Ohana</h2>
        <p><strong>{aviso.alcance}</strong></p>
        <p>{aviso.acceso}</p>
        <p>Versión del aviso: {aviso.version}</p>
      </div>

      {falloNinos ?? (ninos.length > 1 ? (
        <fieldset className="permiso" aria-describedby={falta && !nino ? 'falta-nino' : undefined}>
          <legend>¿Para quién son los permisos?</legend>
          {ninos.map((n, i) => (
            <label key={n.id} className="opcion">
              <input ref={i === 0 ? primero : undefined} type="radio" name="nino" value={n.id} checked={n.id === elegido} onChange={() => setElegido(n.id)} />
              <span>{n.alias}, {n.edad} años</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <div className="permiso">
          <h2>¿Para quién son los permisos?</h2>
          <p>{nino ? `${nino.alias}, ${nino.edad} años` : 'Todavía no hay niños en tu cuenta.'}</p>
        </div>
      ))}

      <div className="permiso" role="group" aria-labelledby="permiso-base">
        <p className="permiso-tipo">Permiso base</p>
        <h2 id="permiso-base">Registro para dar apoyos</h2>
        <p>{aviso.finalidades.REGISTRO_ABC}</p>
        <div className="decisiones">
          <button className="boton secundario" aria-pressed={decision === 'ACEPTAR'} onClick={() => decidir('ACEPTAR')}>
            {decision === 'ACEPTAR' && <Icono nombre="estable" />}Aceptar
          </button>
          <button className="boton secundario" aria-pressed={decision === 'RECHAZAR'} onClick={() => decidir('RECHAZAR')}>
            {decision === 'RECHAZAR' && <Icono nombre="estable" />}Rechazar
          </button>
        </div>
        <div role="status">
          {nino && decision && <p><strong>Elegiste {decision === 'ACEPTAR' ? 'aceptar' : 'rechazar'} para {nino.alias}. Todavía no se guarda.</strong></p>}
          {falta && !nino && <p id="falta-nino"><strong>{ninos.length ? 'Primero elige para quién es el permiso.' : 'No puedes elegir hasta que haya un niño en tu cuenta.'}</strong></p>}
        </div>
      </div>

      {OPCIONALES.map(({ finalidad, titulo }) => (
        <div key={finalidad} className="permiso">
          <p className="permiso-tipo">Permiso opcional</p>
          <h2 id={`titulo-${finalidad}`}>{titulo}</h2>
          <p>{aviso.finalidades[finalidad]}</p>
          {/* TODO (OH-30): se da a una persona concreta (destinatarioId) y la API no tiene cómo listarlas. */}
          <button className="interruptor" role="switch" aria-checked={false} aria-disabled aria-labelledby={`titulo-${finalidad}`} aria-describedby={`falta-${finalidad}`}>
            <span className="riel" aria-hidden="true" />Desactivado
          </button>
          <p id={`falta-${finalidad}`}><strong>Falta elegir a la persona que tendrá este permiso.</strong> Todavía no se puede activar.</p>
        </div>
      ))}

      <div className="permiso">
        <h2>Cómo retirar un permiso</h2>
        <p>{aviso.retiro}</p>
        <p>El botón para retirarlo estará en esta página cuando las decisiones se guarden.</p>
      </div>
    </>
  )
}
