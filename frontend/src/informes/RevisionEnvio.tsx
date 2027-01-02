import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { Icono } from '../componentes/Icono'
import type { Estudiante } from '../api/directorio'
import { tamano, type Vistas } from './servicio'
import type { useEnvio, Archivo, EstadoArchivo, Via } from './useEnvio'
import type { VistaPdf } from './VistaPdf'

type Vista = ComponentType<Parameters<typeof VistaPdf>[0]>

/** Muestra los bytes que se van a enviar, no el borrador del que salieron. */
function VistaArchivo({ bytes, onVista }: { bytes: Uint8Array<ArrayBuffer>; onVista: (pagina: number, total: number) => void }) {
  const [Visor, setVisor] = useState<Vista | null>(null)
  const [fallo, setFallo] = useState(false)
  const pdf = useMemo(() => new Blob([bytes], { type: 'application/pdf' }), [bytes])
  useEffect(() => {
    let vigente = true
    import('./VistaPdf').then((m) => { if (vigente) setVisor(() => m.VistaPdf) }, () => { if (vigente) setFallo(true) })
    return () => { vigente = false }
  }, [])
  if (fallo) return <p role="alert" className="login-error"><Icono nombre="alerta" /><span>No pudimos mostrar este archivo, así que no se puede enviar. Revisa tu internet, pulsa "Seguir editando" y vuelve a intentarlo.</span></p>
  return Visor && <Visor pdf={pdf} onVista={onVista} onFallo={() => setFallo(true)} />
}

const ESTADOS: Record<EstadoArchivo, string> = {
  pendiente: 'Sin enviar', enviando: 'Enviando…', guardado: 'Guardado', incierto: 'Sin confirmar', ausente: 'No aparece en el servidor', rechazado: 'No se guardó',
}
const ICONOS: Partial<Record<EstadoArchivo, 'estable' | 'alerta' | 'atencion'>> = { guardado: 'estable', rechazado: 'alerta', incierto: 'atencion', ausente: 'atencion' }

type Props = {
  estudiante: Estudiante
  envio: ReturnType<typeof useEnvio>
  reducidas: boolean
  vistas: Record<Via, Vistas>
  onVista: (via: Via, pagina: number, total: number) => void
  onEditar: () => void
}

/** Última revisión: lo que se ve aquí es exactamente lo que se envía. Después muestra qué pasó con cada archivo. */
export function RevisionEnvio({ estudiante, envio, reducidas, vistas, onVista, onEditar }: Props) {
  const { archivos, ocupado, sinComprobar, enviar, comprobar } = envio
  const [listas, setListas] = useState<Via[]>([])
  const [enviado, setEnviado] = useState(false)
  const pregunta = useRef<HTMLHeadingElement>(null)
  useEffect(() => pregunta.current?.focus(), [])

  const hay = (estado: EstadoArchivo) => archivos.some((a) => a.estado === estado)
  const faltan = (via: Via) => vistas[via].total - vistas[via].paginas.length
  // Además de las páginas ya vistas, el visor tiene que haber abierto estos bytes.
  const vistos = archivos.every((a) => listas.includes(a.via) && faltan(a.via) === 0)
  const libre = ocupado === ''

  function adjuntar() {
    if (!vistos || !libre) return
    setEnviado(true)
    void enviar()
  }

  return (
    <>
      <h3 ref={pregunta} tabIndex={-1}>{enviado ? `Informe para ${estudiante.alias}` : `¿Adjuntar al perfil de ${estudiante.alias}, ${estudiante.cursoNombre}?`}</h3>
      {!enviado && <p>Se envía exactamente lo que ves aquí. Para adjuntar, mira todas las páginas. Después no se puede borrar desde Ohana.</p>}
      {!enviado && reducidas && <p>Las fotos se redujeron para que el archivo quepa. Comprueba que se lean bien.</p>}
      {archivos.map((a) => (
        <div key={a.via} className="ficha" role="group" aria-label={a.nombre}>
          <h4>{a.nombre}</h4>
          {enviado && <Resultado archivo={a} />}
          {a.bytes && !enviado && (
            <>
              <p>{tamano(a.bytes.length)}</p>
              <VistaArchivo bytes={a.bytes} onVista={(pagina, total) => {
                setListas((antes) => antes.includes(a.via) ? antes : [...antes, a.via])
                onVista(a.via, pagina, total)
              }} />
              <p role="status">{vistas[a.via].total === 0 ? '' : faltan(a.via) === 0 ? 'Viste todas las páginas.' : faltan(a.via) === 1 ? 'Falta 1 página por ver.' : `Faltan ${faltan(a.via)} páginas por ver.`}</p>
            </>
          )}
        </div>
      ))}
      <p role="status">{ocupado === 'enviando' ? 'Enviando. Puede tardar hasta dos minutos por archivo. No salgas de esta página.' : ocupado === 'comprobando' ? 'Comprobando la lista del servidor…' : ''}</p>
      <div className="decisiones">
        {!enviado ? (
          <>
            <button type="button" className="boton secundario" aria-disabled={!vistos} onClick={adjuntar}>Sí, adjuntar</button>
            <button type="button" className="boton secundario" onClick={onEditar}>Seguir editando</button>
          </>
        ) : libre && (hay('incierto') || hay('ausente') ? (
          <>
            <button type="button" className="boton secundario" onClick={() => void comprobar()}>Comprobar</button>
            {!hay('incierto') && <button type="button" className="boton secundario" onClick={() => void enviar()}>Enviar otra vez</button>}
          </>
        ) : (
          <>
            {hay('pendiente') && <button type="button" className="boton secundario" onClick={() => void enviar()}>{sinComprobar ? 'Reintentar' : 'Enviar lo que falta'}</button>}
            <button type="button" className="boton secundario" onClick={onEditar}>Seguir editando</button>
          </>
        ))}
      </div>
    </>
  )
}

function Resultado({ archivo: { estado, motivo } }: { archivo: Archivo }) {
  const icono = ICONOS[estado]
  return <p role="status">{icono && <><Icono nombre={icono} /> </>}<strong>{ESTADOS[estado]}.</strong> {motivo}</p>
}
