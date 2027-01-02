import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import type { ClienteOhana, VistaImportacion } from '../api/cliente'
import { Icono } from '../componentes/Icono'
import { MarcoEntrada } from '../componentes/MarcoEntrada'
import { useFocoSeguro } from '../crisis/useFocoSeguro'
import '../estilos/historial.css'
import '../estilos/importar.css'
import { Pregunta } from '../historial/Pregunta'
import { LIMITES, SIMULACION, tamano } from '../informes/servicio'
import { ErroresPorFila } from './ErroresPorFila'
import { sePuedeImportar, soloRegistradas, useImportacion, type Fallo, type Paso } from './useImportacion'

const MAXIMO = tamano(LIMITES.archivoBytes)
const FALLOS: Record<Fallo, string> = {
  formato: 'Este archivo no es .csv ni .xlsx. Elige otro.',
  vacio: 'Este archivo está vacío. Elige otro.',
  pesado: `Este archivo pesa más de ${MAXIMO}. Divídelo en partes y elige una.`,
  ilegible: 'No pudimos abrir este archivo. Elígelo otra vez.',
  contenido: 'El servidor no pudo leer este archivo. Revisa que tenga las cuatro columnas obligatorias, sin títulos repetidos, y hasta 5000 filas. Si es CSV, guárdalo como "CSV UTF-8".',
  grande: `El servidor dice que el archivo es muy grande. El máximo es ${MAXIMO}. Divídelo en partes y elige una.`,
  permiso: 'Tu cuenta no tiene permiso para importar estudiantes.',
  conexion: 'No hay conexión con Ohana. Revisa tu internet y vuelve a intentarlo.',
  servidor: 'Ohana tuvo un problema. Vuelve a intentarlo en un momento.',
}
/** Por qué no se sabe si se importó. */
const DUDAS: Partial<Record<Fallo, string>> = {
  conexion: 'No llegó la respuesta del servidor.',
  servidor: 'El servidor tuvo un problema al importar.',
  permiso: 'Tu cuenta ya no tiene permiso para importar, y un intento anterior quedó sin respuesta.',
}
const DUDA_RECHAZO = 'El servidor no aceptó este intento, y uno anterior quedó sin respuesta.'
const SIN_RED = 'No hay conexión, así que no se envió nada. Revisa tu internet y vuelve a intentarlo.'

const estudiantes = (n: number) => `${n} ${n === 1 ? 'estudiante' : 'estudiantes'}`
const filas = (n: number) => `${n} ${n === 1 ? 'fila' : 'filas'}`

/** Una sola línea para el lector de pantalla. La lista de errores no se anuncia entera. */
function anuncio(paso: Paso): string {
  switch (paso.tipo) {
    case 'revisando': return 'Revisando el archivo…'
    case 'importando': return 'Importando…'
    case 'revisado': {
      const { totalFilas, validas, invalidas } = paso.vista
      if (totalFilas === 0) return 'El archivo no tiene estudiantes.'
      if (soloRegistradas(paso.vista)) return 'Estos estudiantes ya están registrados. No hay nada nuevo que importar.'
      return `Vista previa lista: ${filas(totalFilas)}, ${validas} ${validas === 1 ? 'lista' : 'listas'} y ${invalidas} con error.`
    }
    case 'terminado': return `Importación completa: ${estudiantes(paso.cantidad)}.`
    default: return ''
  }
}

/** Importar estudiantes desde CSV o Excel (OH-46), solo para DECE / Inclusión. */
export function ImportarEstudiantes({ cliente, salir }: { cliente: ClienteOhana; salir: ReactNode }) {
  const importacion = useImportacion(cliente)
  const { paso, nombre, incierto, bloqueado, enRiesgo } = importacion
  const [saliendo, setSaliendo] = useState(false)
  const [cancelado, setCancelado] = useState(false)
  const navegar = useNavigate()
  const entrada = useRef<HTMLInputElement>(null)
  const boton = useRef<HTMLButtonElement>(null)
  const { destino: titulo, zona } = useFocoSeguro<HTMLHeadingElement>()

  useEffect(() => {
    if (!enRiesgo) return
    // Al recargar o cerrar la pestaña, el navegador también pregunta.
    const preguntar = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', preguntar)
    return () => window.removeEventListener('beforeunload', preguntar)
  }, [enRiesgo])

  function preguntarAlSalir(e: MouseEvent) {
    // Abrir el enlace en otra pestaña no borra nada.
    if (!enRiesgo || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    setSaliendo(true)
  }

  function elegir(archivo: File | undefined) {
    // El campo se vacía para no retener el archivo y poder elegir el mismo otra vez.
    if (entrada.current) entrada.current.value = ''
    if (!archivo) return
    setCancelado(false)
    void importacion.elegir(archivo)
  }

  function importar() {
    setSaliendo(false)
    void importacion.importar()
  }

  function cancelar() {
    boton.current?.focus()
    setCancelado(true)
    importacion.cancelar()
  }

  const botonCancelar = <button type="button" className="boton secundario" onClick={cancelar}>Cancelar</button>

  return (
    <MarcoEntrada institucion accion={<><Link className="enlace" to="/inclusion" onClick={preguntarAlSalir}><Icono nombre="volver" />Volver al directorio</Link>{salir}</>}>
      <h1 tabIndex={-1}>Importar estudiantes</h1>
      <div className="permisos importar" {...zona}>
        {saliendo && enRiesgo && (
          <section className="permiso">
            <Pregunta titulo="¿Salir de la importación?" si="Salir" no="Seguir aquí" onSi={() => void navegar('/inclusion')} onNo={() => setSaliendo(false)}>
              <p>
                {paso.tipo === 'importando' ? 'Se está importando. Aunque salgas, los estudiantes podrían quedar registrados.' : 'No sabemos si los estudiantes se importaron.'}
                {' '}Si sales, no podrás comprobarlo desde aquí.
              </p>
            </Pregunta>
          </section>
        )}

        <section className="permiso" aria-labelledby="archivo">
          <h2 id="archivo">Archivo de estudiantes</h2>
          <p>Usa un archivo .csv o .xlsx de hasta {MAXIMO}. La primera fila lleva los títulos de estas columnas:</p>
          <ul className="importar-columnas">
            <li><b>claveExterna:</b> un código distinto para cada estudiante.</li>
            <li><b>alias:</b> solo letras, espacios o guiones.</li>
            <li><b>edad:</b> un número entero de 3 a 8.</li>
            <li><b>cursoNombre:</b> el curso, con el nombre que tiene en Ohana.</li>
            <li><b>familiaId:</b> opcional. Puede quedar vacía.</li>
          </ul>
          <p><strong>Usa alias, no nombres reales.</strong></p>
          <p>Si es CSV, guárdalo en Excel como "CSV UTF-8".</p>
          <input ref={entrada} type="file" accept=".csv,.xlsx" hidden onChange={(e) => elegir(e.target.files?.[0])} />
          <button ref={boton} type="button" className={paso.tipo === 'elegir' ? 'boton' : 'boton secundario'} aria-disabled={bloqueado} onClick={() => { if (!bloqueado) entrada.current?.click() }}>
            {paso.tipo === 'elegir' ? 'Elegir archivo' : 'Elegir otro archivo'}
          </button>
        </section>

        <p role="status" className="importar-anuncio">{cancelado && paso.tipo === 'elegir' ? 'Se descartó el archivo.' : anuncio(paso)}</p>

        {paso.tipo !== 'elegir' && (
          <section className="permiso" aria-labelledby="resultado">
            <h2 id="resultado" ref={titulo} tabIndex={-1}>{TITULOS[paso.tipo]}</h2>
            {paso.tipo !== 'terminado' && <p className="importar-nombre">Archivo: {nombre}</p>}
            {/* Siempre presente, para que el lector de pantalla anuncie lo que aparece dentro. */}
            <div role="alert"><Aviso paso={paso} incierto={incierto} /></div>

            {paso.tipo === 'revisado' && <Vista vista={paso.vista} incierto={incierto} />}
            {paso.tipo === 'importando' && <p>No cierres esta página. Puede tardar hasta dos minutos.</p>}
            {paso.tipo === 'terminado' && (
              <>
                <p><strong>{paso.cantidad === 1 ? 'Se importó 1 estudiante.' : `Se importaron ${estudiantes(paso.cantidad)}.`}</strong></p>
                {paso.reintento && <p>Un intento anterior ya los había guardado. No se duplicó ninguno.</p>}
                <p>El directorio solo muestra cursos de Inicial a 7.º EGB.</p>
                {SIMULACION && <p>Modo de prueba: nada se guardó de verdad.</p>}
                <Link className="boton" to="/inclusion">Ver el directorio</Link>
              </>
            )}

            {/* Un solo botón para importar y reintentar: al cambiar de estado conserva el foco. */}
            {(paso.tipo === 'importando' || paso.tipo === 'incierto' || (paso.tipo === 'revisado' && sePuedeImportar(paso.vista))) && (
              <button type="button" className="boton" aria-disabled={paso.tipo === 'importando'} onClick={importar}>
                {paso.tipo === 'importando' ? 'Importando…' : paso.tipo === 'incierto' ? 'Comprobar y reintentar' : `Importar ${estudiantes(paso.vista.validas)}`}
              </button>
            )}
            {paso.tipo === 'cambio' && <button type="button" className="boton" onClick={() => void importacion.previsualizar()}>Pedir nueva vista previa</button>}
            {paso.tipo === 'fallo' && (incierto || (!paso.alImportar && (paso.fallo === 'conexion' || paso.fallo === 'servidor'))) && (
              <button type="button" className="boton" onClick={() => void importacion.previsualizar()}>Reintentar la vista previa</button>
            )}
            {!bloqueado && paso.tipo !== 'terminado' && botonCancelar}
          </section>
        )}
      </div>
    </MarcoEntrada>
  )
}

const TITULOS: Record<Exclude<Paso['tipo'], 'elegir'>, string> = {
  revisando: 'Revisando el archivo',
  fallo: 'No se pudo continuar',
  revisado: 'Vista previa',
  importando: 'Importando',
  incierto: 'No sabemos si se importó',
  cambio: 'Hace falta otra vista previa',
  terminado: 'Importación completa',
}

function Aviso({ paso, incierto }: { paso: Paso; incierto: boolean }) {
  const texto = mensaje(paso, incierto)
  return texto && <p className="login-error"><Icono nombre="alerta" /><span>{texto}</span></p>
}

function mensaje(paso: Paso, incierto: boolean): string {
  const duda = incierto ? ' No sabemos si el intento anterior se importó.' : ''
  switch (paso.tipo) {
    case 'fallo': return `${FALLOS[paso.fallo]}${paso.alImportar ? ' No se importó ningún estudiante.' : duda}`
    case 'incierto': return paso.sinRed
      ? `${SIN_RED} Todavía no sabemos si el intento anterior se importó.`
      : `${DUDAS[paso.fallo] ?? DUDA_RECHAZO} No sabemos si los estudiantes se importaron. Puedes comprobarlo: si ya se guardaron, no se duplican.`
    case 'cambio': return `Algo cambió en el servidor después de la vista previa.${duda} Pide una vista previa nueva para ver cómo está ahora.`
    case 'revisado': return paso.sinRed ? SIN_RED : ''
    default: return ''
  }
}

function Vista({ vista, incierto }: { vista: VistaImportacion; incierto: boolean }) {
  const { totalFilas, validas, invalidas, duplicadasEnArchivo, yaRegistradas, errores } = vista
  if (totalFilas === 0) return <p>Este archivo solo tiene los títulos: no hay estudiantes para importar. Agrégalos y elige el archivo otra vez.</p>
  const registradas = soloRegistradas(vista)
  // Los dos motivos ya están contados dentro de las filas con error.
  const motivos = [
    duplicadasEnArchivo > 0 && `${filas(duplicadasEnArchivo)} con la clave repetida en el archivo`,
    yaRegistradas > 0 && `${filas(yaRegistradas)} de estudiantes ya registrados`,
  ].filter(Boolean).join(' y ')
  return (
    <>
      <dl className="importar-conteos">
        <div><dt>Filas en total</dt><dd>{totalFilas}</dd></div>
        <div><dt>Listas</dt><dd>{validas}</dd></div>
        <div><dt>{registradas ? 'Ya registradas' : 'Con error'}</dt><dd>{invalidas}</dd></div>
      </dl>
      {registradas ? (
        <p><strong>Estos estudiantes ya están registrados.</strong> No hay nada nuevo que importar.</p>
      ) : invalidas > 0 ? (
        <>
          {motivos && <p>Entre las filas con error hay {motivos}.</p>}
          <p><strong>Todavía no se puede importar.</strong> El archivo se importa completo o no se importa. Corrige o quita estas filas y elígelo otra vez.</p>
        </>
      ) : (
        <p>Todo está listo. La vista previa no guarda nada: falta importar.</p>
      )}
      {incierto && <p>Un intento anterior quedó sin respuesta. Si ya se había guardado, importar otra vez no duplica a nadie.</p>}
      {errores.length > 0 && (
        <>
          <h3>{registradas ? 'Filas ya registradas' : 'Filas con error'}</h3>
          <ErroresPorFila errores={errores} />
        </>
      )}
    </>
  )
}
