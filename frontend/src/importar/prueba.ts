// Simulación de OH-46 para npm run dev:prueba. Datos ficticios: dura hasta recargar y no entra en la compilación.
import type { ArchivoImportacion, ResultadoImportacion, VistaImportacion } from '../api/cliente'

type Curso = { id: string; nombre: string }
type Estudiante = { id: string; alias: string; cursoId: string; cursoNombre: string }
type Fila = Record<'claveexterna' | 'alias' | 'edad' | 'cursonombre' | 'familiaid', string>

const error = (status: number) => Response.json({ code: 'SIMULADO' }, { status })
/** Aquí no se leen los .xlsx: todos dan estos tres estudiantes. */
const XLSX = 'claveExterna,alias,edad,cursoNombre\nXLSX-1,Girasol,4,Inicial 2\nXLSX-2,Tulipán,6,Primero EGB\nXLSX-3,Clavel,8,Cuarto EGB'

const REGISTRADAS = new Set(['EST-900', 'EST-901'])
const LOTES = new Map<string, ResultadoImportacion & { contenido: string }>()
/** Casos que ya ocurrieron: cada uno falla solo la primera vez. */
const OCURRIDOS = new Set<string>()
const primeraVez = (caso: string) => !OCURRIDOS.has(caso) && Boolean(OCURRIDOS.add(caso))

/** Lo justo para los archivos de ejemplo: sin comillas. null: no se puede leer. */
function leer({ formato, contenidoBase64 }: ArchivoImportacion): Fila[] | null {
  let texto = XLSX
  if (formato === 'CSV') {
    try {
      texto = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(contenidoBase64), (c) => c.charCodeAt(0)))
    } catch {
      return null
    }
  }
  const [titulos, ...datos] = texto.trimEnd().split(/\r?\n/)
  const separador = titulos.includes(';') ? ';' : ','
  const columnas = titulos.split(separador).map((t) => t.trim().toLowerCase())
  if (!['claveexterna', 'alias', 'edad', 'cursonombre'].every((c) => columnas.includes(c))) return null
  return datos.map((linea) => {
    const celdas = linea.split(separador)
    return Object.fromEntries(columnas.map((c, i) => [c, celdas[i]?.trim() ?? ''])) as Fila
  })
}

/** Las mismas reglas y mensajes del servidor. */
function evaluar(filas: Fila[], cursos: Curso[]): VistaImportacion {
  const vistas = new Set<string>()
  const errores: VistaImportacion['errores'] = []
  let duplicadasEnArchivo = 0
  let yaRegistradas = 0
  filas.forEach(({ claveexterna, alias, edad, cursonombre, familiaid }, i) => {
    const anotar = (campo: string, codigo: string, mensaje: string) => errores.push({ fila: i + 2, campo, codigo, mensaje })
    if (!/^[\p{L}\p{N}_.:-]{1,120}$/u.test(claveexterna)) anotar('claveExterna', 'CLAVE_INVALIDA', 'La clave externa es obligatoria y admite letras, números, guiones, puntos o dos puntos (máx. 120).')
    else if (vistas.has(claveexterna)) {
      duplicadasEnArchivo++
      anotar('claveExterna', 'DUPLICADA_EN_ARCHIVO', 'La clave externa está repetida dentro del archivo.')
    } else if (REGISTRADAS.has(claveexterna)) {
      yaRegistradas++
      anotar('claveExterna', 'YA_REGISTRADA', 'La clave externa ya existe en esta institución.')
    }
    vistas.add(claveexterna)
    if (!/^[\p{L}\p{M} -]{1,40}$/u.test(alias)) anotar('alias', 'ALIAS_INVALIDO', 'El alias es obligatorio y admite letras, espacios o guiones (máx. 40).')
    if (!/^[3-8]$/.test(edad)) anotar('edad', 'EDAD_INVALIDA', 'La edad debe ser un entero entre 3 y 8 años.')
    // Después de PRUEBA-CURSO-BORRADO, sus cursos ya no existen.
    const borrado = OCURRIDOS.has('PRUEBA-CURSO-BORRADO') && claveexterna === 'PRUEBA-CURSO-BORRADO'
    if (borrado || !cursos.some((c) => c.nombre.toLowerCase() === cursonombre.toLowerCase())) anotar('cursoNombre', 'CURSO_INVALIDO', 'El curso o grado no existe en la institución.')
    if (familiaid) anotar('familiaId', 'FAMILIA_NO_ENCONTRADA', 'La familia o representante no existe en la institución.')
  })
  const invalidas = new Set(errores.map((e) => e.fila)).size
  return { totalFilas: filas.length, validas: filas.length - invalidas, invalidas, duplicadasEnArchivo, yaRegistradas, errores }
}

export function responderImportacion(confirmar: boolean, opciones: RequestInit, cursos: Curso[], guardar: (nuevos: Estudiante[]) => void): Response {
  const archivo = JSON.parse(String(opciones.body)) as ArchivoImportacion
  const filas = leer(archivo)
  if (!filas) return error(400)
  // El servidor no recibe el nombre del archivo: el caso se elige con la primera clave. Están en el README.
  const caso = filas[0]?.claveexterna ?? ''
  if (!confirmar) {
    const previa = /^PRUEBA-PREVIA-(401|403|413|500)$/.exec(caso)
    if (previa) return error(Number(previa[1]))
    if (caso === 'PRUEBA-PREVIA-RED' && primeraVez(caso)) throw new TypeError('Se perdió el envío')
    return Response.json(evaluar(filas, cursos))
  }

  const clave = new Headers(opciones.headers).get('Idempotency-Key') ?? ''
  if (!/^[\w.:-]{8,128}$/.test(clave)) return error(400)
  const previo = LOTES.get(clave)
  if (previo) {
    if (previo.contenido !== archivo.contenidoBase64) return error(409)
    return Response.json({ importId: previo.importId, reintento: true, aceptados: 0, yaRegistrados: previo.aceptados }, { status: 201 })
  }
  const rechazo = /^PRUEBA-IMPORTAR-(400|401|403|413)$/.exec(caso)
  if (rechazo) return error(Number(rechazo[1]))
  if (caso === 'PRUEBA-SIN-GUARDAR' && primeraVez(caso)) throw new TypeError('Se perdió el envío')
  // Otra persona importó a los mismos estudiantes después de la vista previa.
  if (caso === 'PRUEBA-YA-IMPORTADO' && primeraVez(caso)) for (const f of filas) REGISTRADAS.add(f.claveexterna)
  if (caso === 'PRUEBA-CURSO-BORRADO') primeraVez(caso)

  const vista = evaluar(filas, cursos)
  if (vista.totalFilas === 0) return error(400)
  if (vista.invalidas > 0) return error(vista.errores.every((e) => e.codigo === 'YA_REGISTRADA') ? 409 : 422)
  const resultado = { importId: crypto.randomUUID(), reintento: false, aceptados: filas.length, yaRegistrados: 0 }
  LOTES.set(clave, { ...resultado, contenido: archivo.contenidoBase64 })
  guardar(filas.map((f) => {
    REGISTRADAS.add(f.claveexterna)
    const curso = cursos.find((c) => c.nombre.toLowerCase() === f.cursonombre.toLowerCase())!
    return { id: crypto.randomUUID(), alias: f.alias, cursoId: curso.id, cursoNombre: curso.nombre }
  }))
  if (caso === 'PRUEBA-SIN-RESPUESTA') throw new TypeError('Se guardó, pero se perdió la respuesta')
  if (caso === 'PRUEBA-ERROR-500') return error(500)
  return Response.json(resultado, { status: 201 })
}
