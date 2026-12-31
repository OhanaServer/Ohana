import { useEffect, useId, useRef, useState } from 'react'
import { ErrorApi, type BorradorDiac, type CamposDiac, type ClienteOhana, type DiacValidado, type GradoDiac } from '../api/cliente'
import type { Estudiante } from '../api/directorio'
import { Icono } from '../componentes/Icono'
import { useFocoSeguro } from '../crisis/useFocoSeguro'
import { Aprobacion, type EstadoAprobacion } from './Aprobacion'
import { Pregunta } from './Pregunta'
import { diaYHora } from './textos'

const MAXIMO = 2000

const GRADOS: Record<GradoDiac, string> = {
  1: 'Grado 1: acceso',
  2: 'Grado 2: participación',
  3: 'Grado 3: objetivo individual',
}

const CAMPOS: [keyof CamposDiac, string][] = [
  ['objetivo', 'Objetivo'], ['estrategia', 'Estrategia'], ['evaluacion', 'Evaluación'], ['apoyo', 'Apoyo'],
]

const SIGUEN = 'El historial y el reporte no cambian.'

/** Por qué no hay borrador. Cada número viene del contrato. */
function motivo(e: unknown): string {
  const { tipo, estado } = e instanceof ErrorApi ? e : new ErrorApi('servidor')
  if (tipo === 'sin-conexion') return 'No hay conexión para preparar el borrador.'
  if (estado === 404) return 'No encontramos ese expediente del estudiante.'
  if (estado === 422) return 'Todavía no hay registros suficientes para preparar un borrador. Hacen falta al menos tres episodios recientes con la misma respuesta en "¿Qué pasó antes?", y que sean la mayoría.'
  if (estado === 502) return 'La IA devolvió una respuesta que no se puede usar, así que se descartó.'
  if (estado === 503) return 'La IA no está disponible ahora.'
  return 'Ohana no pudo preparar el borrador.'
}

type Props = {
  cliente: ClienteOhana
  estudiante: Estudiante
  /** Tampoco hay permiso para el historial: la página retira todos los datos. */
  onSinPermiso: (aviso?: string) => void
}

const INCIERTA = 'No se pudo confirmar si el DIAC se aprobó. Puede haber quedado guardado.'

/** Lo que la persona quiere hacer y que borraría lo que está en pantalla. */
type Cambio = { expediente: string } | { grado: GradoDiac | null } | 'otro'

/**
 * Borrador y aprobación del DIAC (OH-19). Todo queda solo en memoria y se pierde al salir.
 * Si algo falla aquí, el historial y el reporte no cambian.
 */
export function Diac({ cliente, estudiante, onSinPermiso }: Props) {
  const { destino, zona } = useFocoSeguro<HTMLHeadingElement>()
  const [expedientes, setExpedientes] = useState<string[] | null>(null)
  const [falloExpedientes, setFalloExpedientes] = useState('')
  const [intento, setIntento] = useState(0)
  const [expediente, setExpediente] = useState('')
  const [grado, setGrado] = useState<GradoDiac | null>(null)
  const [borrador, setBorrador] = useState<BorradorDiac | null>(null)
  const [campos, setCampos] = useState<CamposDiac | null>(null)
  const [cambio, setCambio] = useState<Cambio | null>(null)
  const [preparando, setPreparando] = useState(false)
  const [error, setError] = useState('')
  const [aprobacion, setAprobacion] = useState<EstadoAprobacion>('no')
  /** Solo lo que devolvió el servidor. Nunca se llena con lo escrito en la página. */
  const [validado, setValidado] = useState<DiacValidado | null>(null)
  /** Expedientes con un envío sin confirmar. */
  const [inciertos, setInciertos] = useState<string[]>([])
  const vista = useRef<AbortController | null>(null)
  const alNegar = useRef(onSinPermiso)

  useEffect(() => { alNegar.current = onSinPermiso })
  useEffect(() => {
    const control = new AbortController()
    vista.current = control
    cliente.expedientes(estudiante.id, control.signal)
      .then((r) => {
        if (control.signal.aborted) return
        const ids = r.expedientes.map((x) => x.expedienteId)
        setExpedientes(ids)
        if (ids.length === 1) setExpediente(ids[0])
      })
      .catch((e) => {
        if (control.signal.aborted) return
        const tipo = e instanceof ErrorApi ? e.tipo : 'servidor'
        if (tipo === 'sin-permiso') return alNegar.current() // esta lectura solo pide el permiso del historial
        if (tipo !== 'sin-sesion') setFalloExpedientes(tipo === 'sin-conexion' ? 'No hay conexión para buscar el expediente.' : 'No se pudo buscar el expediente.')
      })
    return () => control.abort()
  }, [cliente, estudiante.id, intento])

  const incierta = inciertos.includes(expediente)
  const fijo = preparando || cambio !== null || aprobacion !== 'no'
  const corregido = borrador !== null && campos !== null && CAMPOS.some(([c]) => campos[c] !== borrador.campos[c])

  function quitarBorrador() {
    setBorrador(null)
    setCampos(null)
    setAprobacion('no')
  }

  /** Antes de borrar algo que la persona escribió, se le pregunta. */
  function pedir(nuevo: Cambio) {
    if (fijo) return
    if (corregido || validado || (borrador && incierta)) setCambio(nuevo)
    else aplicar(nuevo)
  }

  function aplicar(nuevo: Cambio) {
    setCambio(null)
    setError('')
    if (nuevo === 'otro') return void preparar()
    quitarBorrador()
    setValidado(null)
    if ('grado' in nuevo) setGrado(nuevo.grado)
    else setExpediente(nuevo.expediente)
  }

  /** Con 403 puede faltar solo el permiso de análisis, o también el del historial. Se comprueba cuál. */
  async function sinPermiso(senal: AbortSignal) {
    quitarBorrador()
    setError(`No tienes permiso para usar el DIAC de este estudiante. La familia debe autorizar el análisis. ${SIGUEN}`)
    try {
      await cliente.reporteBasico(estudiante.id, senal)
    } catch (e) {
      if (!senal.aborted && e instanceof ErrorApi && e.tipo === 'sin-permiso') alNegar.current(inciertos.length > 0 ? INCIERTA : undefined)
    }
  }

  async function preparar() {
    const senal = vista.current!.signal
    if (!expediente) return setError('Elige un expediente.')
    if (!grado) return setError('Elige el grado de adaptación.')
    setPreparando(true)
    try {
      const nuevo = await cliente.prepararDiac(estudiante.id, { expedienteId: expediente, grado }, senal)
      if (senal.aborted) return
      setBorrador(nuevo)
      setCampos(nuevo.campos)
      setValidado(null)
    } catch (e) {
      if (senal.aborted) return
      if (e instanceof ErrorApi && e.tipo === 'sin-permiso') await sinPermiso(senal)
      else if (!(e instanceof ErrorApi && e.tipo === 'sin-sesion')) {
        // El borrador anterior solo se reemplaza cuando llega el nuevo.
        setError(`${motivo(e)} ${borrador ? 'El borrador anterior sigue aquí. ' : validado ? 'El DIAC validado sigue aquí. ' : ''}${SIGUEN}`)
      }
    } finally {
      if (!senal.aborted) setPreparando(false)
    }
  }

  function buscarOtraVez() {
    setFalloExpedientes('')
    setIntento((n) => n + 1)
  }

  function mostrarValidado(diac: DiacValidado) {
    quitarBorrador()
    setValidado(diac)
  }

  return (
    <section className="historial-seccion" aria-labelledby="diac-titulo" {...zona}>
      <h2 id="diac-titulo" ref={destino} tabIndex={-1}>DIAC</h2>
      <p>La IA prepara un borrador a partir de los episodios. Una persona de DECE / Inclusión debe revisarlo, corregirlo y aprobarlo. No es un diagnóstico.</p>
      <p>Ohana todavía no permite volver a consultar un DIAC aprobado. Al recargar o salir, dejarás de verlo aquí.</p>
      {!expedientes && !falloExpedientes && <p role="status">Buscando el expediente…</p>}
      {falloExpedientes && (
        <div className="login-error">
          <Icono nombre="alerta" /><span role="alert">{falloExpedientes} {SIGUEN}</span>
          <button type="button" className="boton secundario" onClick={buscarOtraVez}>Reintentar</button>
        </div>
      )}
      {expedientes?.length === 0 && <p>{estudiante.alias} todavía no tiene un expediente, y el DIAC lo necesita. {SIGUEN}</p>}

      {expedientes && expedientes.length > 0 && (
        <>
          {expedientes.length > 1 && (
            <div className="campo">
              <label htmlFor="diac-expediente">Expediente</label>
              <select id="diac-expediente" value={expediente} aria-disabled={fijo} onChange={(e) => pedir({ expediente: e.target.value })}>
                <option value="">Elige un expediente</option>
                {expedientes.map((x) => <option key={x} value={x}>Expediente que termina en {x.slice(-4)}</option>)}
              </select>
            </div>
          )}
          <div className="campo">
            <label htmlFor="diac-grado">Grado de adaptación</label>
            <select id="diac-grado" value={grado ?? ''} aria-disabled={fijo} onChange={(e) => pedir({ grado: (Number(e.target.value) || null) as GradoDiac | null })}>
              <option value="">Elige un grado</option>
              {([1, 2, 3] as const).map((g) => <option key={g} value={g}>{GRADOS[g]}</option>)}
            </select>
          </div>
          <button type="button" className="boton secundario" aria-disabled={fijo} onClick={() => pedir('otro')}>
            {borrador || validado ? 'Preparar otro borrador' : 'Preparar borrador'}
          </button>
          {cambio && (
            <Pregunta titulo={validado ? '¿Dejar de ver el DIAC validado?' : '¿Borrar tus correcciones?'} si={validado ? 'Continuar' : 'Borrar y continuar'} no="Conservar" onSi={() => aplicar(cambio)} onNo={() => setCambio(null)}>
              <p>{validado ? 'Sigue guardado en el servidor, pero no podrás volver a consultarlo desde aquí.' : 'Si continúas, se borrarán los cambios que hiciste en este borrador.'}</p>
            </Pregunta>
          )}
        </>
      )}

      <p role="status">{preparando && 'Preparando el borrador…'}</p>
      <div role="alert">{error && <p className="login-error"><Icono nombre="alerta" /><span>{error}</span></p>}</div>

      <div role="alert">
        {incierta && !validado && <p className="login-error"><Icono nombre="alerta" /><span>{INCIERTA} No lo enviaremos otra vez por nuestra cuenta. Si vuelves a aprobarlo, podría crearse otra versión.</span></p>}
      </div>
      <p role="status">{validado && `El servidor confirmó la aprobación del DIAC de ${estudiante.alias}.`}</p>

      {validado && (
        <div className="diac-borrador">
          <p><span className="estado estable"><Icono nombre="estable" />VALIDADO_DECE</span></p>
          <h3>DIAC de {estudiante.alias}, grado {validado.grado}</h3>
          <p>Versión {validado.version}. Aprobado el <time dateTime={validado.validadoEn}>{diaYHora(validado.validadoEn)}</time> (hora de Ecuador).</p>
          {incierta && <p>Un envío anterior quedó sin confirmar, así que puede existir otra versión con ese contenido.</p>}
          <dl>{CAMPOS.map(([c, etiqueta]) => <div key={c}><dt>{etiqueta}</dt><dd>{validado.campos[c]}</dd></div>)}</dl>
        </div>
      )}

      {borrador && campos && (
        <div className="diac-borrador">
          <p><span className="estado atencion"><Icono nombre="atencion" />Borrador sin validar</span></p>
          <h3>Borrador DIAC de {estudiante.alias}, grado {borrador.grado}</h3>
          {borrador.respaldoLocal && <p>La IA externa no respondió. Este borrador se preparó con las reglas de Ohana.</p>}
          <ul>{[...borrador.observaciones, ...borrador.limites].map((l) => <li key={l}>{l}</li>)}</ul>
          <div className="diac-campos">
            {CAMPOS.map(([c, etiqueta]) => (
              <Campo key={c} nombre={c} etiqueta={etiqueta} texto={campos[c]} fijo={fijo} onTexto={(t) => setCampos({ ...campos, [c]: t })} />
            ))}
          </div>
          <details>
            <summary>Referencias para la revisión</summary>
            <ul>
              {borrador.referencias.map((r) => (
                <li key={r.tema}><a href={r.url} target="_blank" rel="noreferrer">{r.fuente} (se abre en otra pestaña)</a>. {r.revision}</li>
              ))}
            </ul>
          </details>
          <Aprobacion cliente={cliente} estudiante={estudiante}
            datos={{ expedienteId: borrador.expedienteId, grado: borrador.grado, campos: recortar(campos) }}
            estado={aprobacion} onEstado={setAprobacion} invalido={CAMPOS.some(([c]) => falta(campos[c]) !== '')} bloqueado={preparando || cambio !== null}
            incierta={incierta} onIncierta={() => setInciertos((lista) => [...lista, borrador.expedienteId])} onValidado={mostrarValidado} onSinPermiso={() => sinPermiso(vista.current!.signal)} />
        </div>
      )}
    </section>
  )
}

type CampoProps = { nombre: string; etiqueta: string; texto: string; fijo: boolean; onTexto: (t: string) => void }

const recortar = (c: CamposDiac): CamposDiac =>
  ({ objetivo: c.objetivo.trim(), estrategia: c.estrategia.trim(), evaluacion: c.evaluacion.trim(), apoyo: c.apoyo.trim() })

/** Error de un campo antes de enviarlo, o vacío. */
function falta(texto: string) {
  const largo = texto.trim().length
  return largo === 0 ? 'Escribe este campo.' : largo > MAXIMO ? 'Acorta el texto.' : ''
}

function Campo({ nombre, etiqueta, texto, fijo, onTexto }: CampoProps) {
  const id = useId()
  const problema = falta(texto)
  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      <textarea id={id} name={nombre} rows={4} value={texto} readOnly={fijo} aria-invalid={problema ? true : undefined} aria-describedby={`${id}-largo`}
        onChange={(e) => { if (!fijo) onTexto(e.target.value) }} />
      <p id={`${id}-largo`} className={problema ? 'campo-error' : undefined}>
        {problema && <Icono nombre="alerta" />}<span>{texto.trim().length} de {MAXIMO} letras. {problema}</span>
      </p>
    </div>
  )
}
