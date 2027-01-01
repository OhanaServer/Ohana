import { useEffect, useRef, useState } from 'react'
import { Icono } from '../componentes/Icono'
import { useFocoSeguro } from '../crisis/useFocoSeguro'
import { LIMITES } from './servicio'
import { useCamara, type EstadoCamara } from './useCamara'

const OTRAS_VIAS = 'Puedes agregar el informe como PDF o escribir un resumen. Lo que ya elegiste sigue aquí.'
const FALLOS: Partial<Record<EstadoCamara, string>> = {
  denegada: `No hay permiso para usar la cámara. Puedes darlo en los ajustes del navegador. ${OTRAS_VIAS}`,
  'no-disponible': `No encontramos una cámara en este equipo. ${OTRAS_VIAS}`,
  error: `No pudimos usar la cámara. Revisa que otra aplicación no la esté usando. ${OTRAS_VIAS}`,
}

/** Muestra una foto que solo está en memoria. Al quitarla de la pantalla, se suelta su dirección temporal. */
export function Foto({ imagen, descripcion }: { imagen: Blob; descripcion: string }) {
  const img = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const direccion = URL.createObjectURL(imagen)
    img.current!.src = direccion
    return () => URL.revokeObjectURL(direccion)
  }, [imagen])
  return <img ref={img} className="informe-foto" alt={descripcion} />
}

type Props = { cuantas: number; onUsar: (foto: Blob) => void; onPendiente: (pendiente: boolean) => void }

/** Tomar una foto del documento. El permiso se pide solo al pulsar "Abrir la cámara". */
export function TomarFoto({ cuantas, onUsar, onPendiente }: Props) {
  const { estado, flujo, encender, apagar, tomar } = useCamara()
  const [foto, setFoto] = useState<Blob | null>(null)
  const [lista, setLista] = useState(false) // el video ya tiene imagen
  const video = useRef<HTMLVideoElement>(null)
  const titulo = useRef<HTMLHeadingElement>(null)
  // Si desaparece el control con el foco (por ejemplo, "Cancelar" al negarse el permiso), el foco vuelve al botón.
  const { destino: boton, zona } = useFocoSeguro<HTMLButtonElement>()
  const lleno = cuantas >= LIMITES.fotos
  const abierta = foto !== null || estado === 'pidiendo' || estado === 'encendida'
  const avisar = useRef(onPendiente)

  useEffect(() => { avisar.current = onPendiente })
  // Con la cámara abierta o una foto sin decidir, todavía no se puede adjuntar.
  useEffect(() => avisar.current(abierta), [abierta])

  useEffect(() => {
    if (!flujo || !video.current) return
    video.current.srcObject = flujo
    titulo.current?.focus()
  }, [flujo])
  useEffect(() => { if (foto) titulo.current?.focus() }, [foto])

  function abrir() {
    if (lleno || estado === 'pidiendo') return
    setFoto(null)
    setLista(false)
    void encender()
  }

  async function capturar() {
    if (!lista || !video.current) return
    const nueva = await tomar(video.current)
    if (nueva) setFoto(nueva)
  }

  function cerrar() {
    apagar()
    setFoto(null)
    boton.current?.focus()
  }

  return (
    <section className="permiso" aria-labelledby="via-foto" {...zona}>
      <h2 id="via-foto">Foto del informe</h2>
      <p>Hasta {LIMITES.fotos} fotos. No se guardan en la galería.</p>
      <p id="solo-documento"><strong>Fotografía solo el documento, sin niñas ni niños.</strong></p>
      <button ref={boton} type="button" className="boton secundario" aria-disabled={lleno || estado === 'pidiendo'} aria-describedby="solo-documento" onClick={abrir}>{estado === 'encendida' ? 'Reiniciar la cámara' : 'Abrir la cámara'}</button>
      <p role="status">{estado === 'pidiendo' ? 'Esperando el permiso de la cámara…'
        : estado === 'interrumpida' ? 'La cámara no se encendió porque saliste de la página. Puedes abrirla otra vez.'
        : estado === 'pausada' ? 'La cámara se apagó porque saliste de la página.'
        : lleno ? `Ya tienes ${LIMITES.fotos} fotos. Quita una para tomar otra.` : ''}</p>
      {estado === 'pidiendo' && <div className="decisiones"><button type="button" className="boton secundario" onClick={cerrar}>Cancelar</button></div>}
      <div role="alert">{FALLOS[estado] && <p className="login-error"><Icono nombre="alerta" /><span>{FALLOS[estado]}</span></p>}</div>
      {estado === 'encendida' && (
        <div className="confirmar">
          <h3 ref={titulo} tabIndex={-1}>Cámara encendida</h3>
          <video ref={video} className="informe-foto" autoPlay muted playsInline aria-label="Imagen de la cámara" onLoadedData={() => setLista(true)} />
          <div className="decisiones">
            <button type="button" className="boton secundario" aria-disabled={!lista} onClick={() => void capturar()}>Tomar foto</button>
            <button type="button" className="boton secundario" onClick={cerrar}>Cancelar</button>
          </div>
        </div>
      )}
      {foto && (
        <div className="confirmar">
          <h3 ref={titulo} tabIndex={-1}>¿Se lee bien?</h3>
          <Foto imagen={foto} descripcion="Foto que acabas de tomar" />
          <div className="decisiones">
            <button type="button" className="boton secundario" onClick={() => { onUsar(foto); cerrar() }}>Usar esta foto</button>
            <button type="button" className="boton secundario" onClick={abrir}>Repetir</button>
            <button type="button" className="boton secundario" onClick={cerrar}>Descartar</button>
          </div>
        </div>
      )}
    </section>
  )
}
