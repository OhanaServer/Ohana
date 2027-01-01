import { useEffect, useRef, useState } from 'react'
import { ErrorApi, type ClienteOhana, type ReporteBasico } from '../api/cliente'
import type { Estudiante } from '../api/directorio'
import { Icono } from '../componentes/Icono'
import { useFocoSeguro } from '../crisis/useFocoSeguro'
import { leerHistorial } from './leerHistorial'
import { ListaEpisodios } from './ListaEpisodios'
import { dia, diaYHora, ORDEN, SIN_VALORACION, VALORACIONES, type Episodio } from './textos'

type Props = {
  cliente: ClienteOhana
  estudiante: Estudiante
  episodios: Episodio[]
  /** Se leyó de nuevo el historial porque los conteos no coincidían. */
  onEpisodios: (episodios: Episodio[]) => void
  onSinPermiso: () => void
}

type Estado = { tipo: 'comprobando' } | { tipo: 'listo'; conteos: ReporteBasico; leido: string } | { tipo: 'error'; texto: string }

const ERRORES = {
  incompleto: 'El historial leído no coincide con los conteos del servidor. Para no entregar un PDF incompleto, no se puede exportar todavía.',
  conexion: 'No hay conexión para comprobar que el reporte esté completo, así que no se puede exportar todavía. El historial sigue disponible.',
  servidor: 'No se pudo comprobar que el reporte esté completo, así que no se puede exportar todavía. El historial sigue disponible.',
}

const cuantos = (episodios: Episodio[], efectividad: Episodio['efectividad']) => episodios.filter((e) => e.efectividad === efectividad).length

function coinciden(episodios: Episodio[], c: ReporteBasico) {
  return c.total === episodios.length && c.si === cuantos(episodios, 'SI') && c.parcial === cuantos(episodios, 'PARCIAL')
    && c.no === cuantos(episodios, 'NO') && c.sinValoracion === cuantos(episodios, null)
}

/**
 * Reporte del historial (OH-19). No usa la IA ni incluye el DIAC.
 * Se exporta con la impresión del navegador, solo si están todos los episodios y con la vista previa abierta.
 */
export function Reporte({ cliente, estudiante, episodios, onEpisodios, onSinPermiso }: Props) {
  const { destino, zona } = useFocoSeguro<HTMLHeadingElement>()
  const [estado, setEstado] = useState<Estado>({ tipo: 'comprobando' })
  const [abierto, setAbierto] = useState(false)
  const [intento, setIntento] = useState(0)
  const actual = useRef({ episodios, onEpisodios, onSinPermiso })

  useEffect(() => { actual.current = { episodios, onEpisodios, onSinPermiso } })
  useEffect(() => {
    const control = new AbortController()
    const senal = control.signal
    void (async () => {
      try {
        let lista = actual.current.episodios
        let conteos = await cliente.reporteBasico(estudiante.id, senal)
        if (senal.aborted) return
        if (!coinciden(lista, conteos)) {
          // Pudo llegar un episodio o una valoración entre las dos lecturas: se lee todo una vez más.
          lista = await leerHistorial(cliente, estudiante.id, senal)
          conteos = await cliente.reporteBasico(estudiante.id, senal)
          if (senal.aborted) return
          actual.current.onEpisodios(lista)
        }
        setEstado(coinciden(lista, conteos) ? { tipo: 'listo', conteos, leido: new Date().toISOString() } : { tipo: 'error', texto: ERRORES.incompleto })
      } catch (e) {
        if (senal.aborted) return
        const tipo = e instanceof ErrorApi ? e.tipo : 'servidor'
        if (tipo === 'sin-permiso') return actual.current.onSinPermiso()
        if (tipo !== 'sin-sesion') setEstado({ tipo: 'error', texto: tipo === 'sin-conexion' ? ERRORES.conexion : ERRORES.servidor })
      }
    })()
    return () => control.abort()
  }, [cliente, estudiante.id, intento])

  function reintentar() {
    setEstado({ tipo: 'comprobando' })
    setIntento((n) => n + 1)
  }

  const vacio = episodios.length === 0
  const listo = estado.tipo === 'listo' && !vacio ? estado : null

  return (
    <section className="historial-seccion seccion-reporte" aria-labelledby="reporte-titulo" {...zona}>
      <h2 id="reporte-titulo" ref={destino} tabIndex={-1}>Reporte en PDF</h2>
      <p role="status">{estado.tipo === 'comprobando' && 'Comprobando que el reporte esté completo…'}</p>
      {estado.tipo === 'error' && (
        <div className="login-error">
          <Icono nombre="alerta" /><span role="alert">{estado.texto}</span>
          <button type="button" className="boton secundario" onClick={reintentar}>Reintentar</button>
        </div>
      )}
      {estado.tipo === 'listo' && vacio && <p>No hay registros para exportar.</p>}
      {!listo && <p className="solo-impresion">Este reporte todavía no está listo o no tiene registros. No lo uses como historial del estudiante.</p>}
      {listo && (
        <>
          <p>Reúne todos los episodios registrados. No usa inteligencia artificial y no incluye el DIAC.</p>
          <div className="historial-acciones">
            <button type="button" className="boton secundario" aria-expanded={abierto} aria-controls={abierto ? 'reporte' : undefined} onClick={() => setAbierto(!abierto)}>
              {abierto ? 'Ocultar vista previa' : 'Ver vista previa'}
            </button>
            {abierto && <button type="button" className="boton" onClick={() => window.print()}>Exportar PDF</button>}
          </div>
          {abierto && <p>Al exportar, elige "Guardar como PDF". Si aparece la opción "Encabezados y pies de página", desactívala: podría agregar la dirección de esta página.</p>}
          {/* Con la vista previa cerrada, Ctrl+P imprime solo este aviso. */}
          {!abierto && <p className="solo-impresion">Abre la vista previa del reporte y revísala antes de exportarlo.</p>}
          {abierto && <article id="reporte" className="reporte" aria-label="Vista previa del reporte">
            <h3>Reporte del historial ABC</h3>
            <dl className="reporte-datos">
              <div><dt>Estudiante</dt><dd>{estudiante.alias}</dd></div>
              <div><dt>Grado</dt><dd>{estudiante.cursoNombre}</dd></div>
              <div><dt>Período</dt><dd>Del {dia(episodios[episodios.length - 1].momento)} al {dia(episodios[0].momento)}</dd></div>
              <div><dt>Episodios</dt><dd>{listo.conteos.total}</dd></div>
              <div><dt>{VALORACIONES.SI}</dt><dd>{listo.conteos.si}</dd></div>
              <div><dt>{VALORACIONES.PARCIAL}</dt><dd>{listo.conteos.parcial}</dd></div>
              <div><dt>{VALORACIONES.NO}</dt><dd>{listo.conteos.no}</dd></div>
              <div><dt>{SIN_VALORACION}</dt><dd>{listo.conteos.sinValoracion}</dd></div>
              <div><dt>Datos leídos</dt><dd>{diaYHora(listo.leido)}</dd></div>
            </dl>
            <p>Son observaciones registradas por adultos. No son un diagnóstico ni reemplazan una evaluación profesional.</p>
            <p><strong>{ORDEN}</strong></p>
            <ListaEpisodios episodios={episodios} />
          </article>}
        </>
      )}
    </section>
  )
}
