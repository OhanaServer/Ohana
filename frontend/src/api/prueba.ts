// Modo de prueba (npm run dev:prueba). Datos ficticios que imitan backend/contracts/openapi.v1.json. No entra en la compilación.
import { responderHistorial } from '../historial/prueba'
import { responderImportacion } from '../importar/prueba'
import { guardarDocumento, listarDocumentos, responderVoz, sinHistorial } from '../informes/prueba'

const CLAVE = 'ejemplo-ficticio-123'
const CUENTAS: Record<string, string> = {
  'docente@example.test': 'DOCENTE',
  'inclusion@example.test': 'DECE_INCLUSION',
  'familia@example.test': 'REPRESENTANTE',
}
// Cuentas de Inclusión que provocan cada error en el directorio. Están en el README.
const CUENTAS_DE_ERROR: Record<string, number> = {
  'error.sesion@example.test': 401,
  'error.permiso@example.test': 403,
  'error.grado@example.test': 403, // solo al elegir un grado
  'error.servidor@example.test': 500,
}
// Correo de cada token entregado.
const SESIONES = new Map<string, string>()

// Directorio: el último curso es ADOLESCENTE y no debe aparecer en la pantalla.
const CURSOS = [
  ['Ingreso v1', 'INFANTIL', 'Nube'],
  ['Inicial 2', 'INFANTIL', 'Sol', 'Mar', 'Luna'],
  ['Primero EGB', 'INFANTIL', 'Río', 'Estrella', 'Lluvia', 'Arena'],
  ['Tercero EGB', 'INFANTIL'],
  ['Cuarto EGB', 'INFANTIL', 'Colibrí'],
  ['Séptimo EGB', 'INFANTIL', 'Bosque', 'Cometa', 'Duna', 'Faro'],
  ['Octavo EGB', 'ADOLESCENTE', 'Trueno', 'Volcán'],
].map(([nombre, age_segment, ...alias], i) => ({ id: `00000000-0000-4000-8000-0000000001${i}0`, nombre, age_segment, alias }))
  .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
const ESTUDIANTES = CURSOS.flatMap((c) => c.alias.map((alias, i) => ({ id: c.id.slice(0, -1) + (i + 1), alias, cursoId: c.id, cursoNombre: c.nombre })))
  .sort((a, b) => a.alias.localeCompare(b.alias, 'es'))

// Copia del ejemplo del contrato.
const AVISO = {
  version: '1.1.0',
  alcance: 'Orientación educativa. No ofrece diagnóstico ni sustituye la atención profesional.',
  finalidades: {
    REGISTRO_ABC: 'Guardar alias, edad, observaciones y valoraciones para priorizar apoyos de este perfil.',
    INTERVENCION: 'Permitir al docente o psicólogo elegido registrar episodios y valorar los propios. El docente asignado también podrá leer las pautas de aula autorizadas para su materia.',
    HISTORIAL: 'Permitir a la persona elegida de psicología o DECE/Inclusión consultar el historial ABC y las valoraciones.',
  },
  acceso: 'La familia o representante titular gestiona el perfil. Cada permiso adicional empieza desactivado.',
  retiro: 'Puedes retirar permisos en consentimientos. El retiro bloquea usos futuros y conserva la constancia y los registros previos. La ayuda local sigue disponible.',
}
// Datos en memoria: al recargar la página, la prueba empieza de nuevo.
const TITULAR = '00000000-0000-4000-8000-000000000003'
type Constancia = { perfilId: string; destinatarioId: string; finalidad: string; decision: string; version: string; autorizanteId: string; momento: string }
const NINOS = [
  { alias: 'Sol', edad: 6, id: '00000000-0000-4000-8000-000000000001', familiaId: TITULAR },
  { alias: 'Mar', edad: 4, id: '00000000-0000-4000-8000-000000000002', familiaId: TITULAR },
]
const DECISIONES: Constancia[] = NINOS.map((n) => constancia(n.id, 'ACEPTAR', '2026-01-10T10:02:00.000Z'))
const ERRORES: Record<number, string> = { 400: 'ENTRADA_INVALIDA', 401: 'NO_AUTENTICADO', 403: 'ACCESO_DENEGADO', 409: 'CONFLICTO', 500: 'ERROR_INTERNO' }
// Alias que provocan cada error al aceptar. Están en el README.
const ALIAS_DE_ERROR: Record<string, number> = { 'error datos': 400, 'error sesion': 401, 'error permiso': 403, 'error aviso': 409, 'error servidor': 500 }

function constancia(perfilId: string, decision: string, momento = new Date().toISOString()): Constancia {
  return { perfilId, destinatarioId: TITULAR, finalidad: 'REGISTRO_ABC', decision, version: AVISO.version, autorizanteId: TITULAR, momento }
}
const error = (status: number) => Response.json({ code: ERRORES[status] }, { status })
const ultima = (perfilId: string) => DECISIONES.findLast((d) => d.perfilId === perfilId)?.decision

function responderPermisos(ruta: string, opciones: RequestInit): Response {
  if (!new Headers(opciones.headers).get('Authorization')?.startsWith('Bearer prueba.')) return error(401)
  const [camino, consulta] = ruta.split('?')
  if (opciones.method !== 'POST') {
    if (camino === 'ninos') return Response.json({ perfiles: NINOS.filter((n) => ultima(n.id) === 'ACEPTAR'), aviso: AVISO })
    const id = new URLSearchParams(consulta).get('perfilId')
    if (!NINOS.some((n) => n.id === id)) return error(403)
    return Response.json({ decisiones: DECISIONES.filter((d) => d.perfilId === id).reverse(), aviso: AVISO })
  }

  const cuerpo = JSON.parse(String(opciones.body))
  if (camino === 'ninos') {
    const { alias, edad, consentimiento } = cuerpo
    const fallo = ALIAS_DE_ERROR[String(alias).toLowerCase()]
    if (fallo === 409) AVISO.version = '1.1.1' // imita un aviso nuevo
    if (fallo) return error(fallo)
    if (!/^[\p{L}\p{M} -]{1,40}$/u.test(alias) || !Number.isInteger(edad) || edad < 3 || edad > 8 || consentimiento?.decision !== 'ACEPTAR') return error(400)
    if (consentimiento.version !== AVISO.version) return error(409)
    const perfil = { alias, edad, id: crypto.randomUUID(), familiaId: TITULAR }
    NINOS.push(perfil)
    DECISIONES.push(constancia(perfil.id, 'ACEPTAR'))
    return Response.json({ perfil, aviso: AVISO }, { status: 201 })
  }
  if (cuerpo.finalidad !== 'REGISTRO_ABC' || cuerpo.destinatarioId !== TITULAR) return error(400)
  if (!NINOS.some((n) => n.id === cuerpo.perfilId)) return error(403)
  if (cuerpo.version !== AVISO.version) return error(409)
  const nueva = constancia(cuerpo.perfilId, cuerpo.decision)
  DECISIONES.push(nueva)
  return Response.json({ constancia: nueva, aviso: AVISO }, { status: 201 })
}

function responderDirectorio(ruta: string, opciones: RequestInit): Response {
  const correo = SESIONES.get(new Headers(opciones.headers).get('Authorization')?.slice('Bearer '.length) ?? '')
  if (!correo) return error(401)
  const [camino, consulta] = ruta.split('?')
  const cursoId = new URLSearchParams(consulta).get('cursoId')
  const fallo = CUENTAS_DE_ERROR[correo]
  if (fallo && (cursoId || correo !== 'error.grado@example.test')) return error(fallo)
  if (!fallo && CUENTAS[correo] !== 'DECE_INCLUSION') return error(403)
  if (camino === 'cursos') return Response.json({ cursos: CURSOS.map(({ id, nombre, age_segment }) => ({ id, nombre, age_segment })) })
  if (cursoId && !CURSOS.some((c) => c.id === cursoId)) return error(403)
  return Response.json({ estudiantes: ESTUDIANTES.filter((e) => !cursoId || e.cursoId === cursoId) })
}

type Estudiante = (typeof ESTUDIANTES)[number]
/** Comprueba la sesión, el rol y el estudiante. Si algo falta, devuelve el error. */
function buscarEstudiante(id: string | null, opciones: RequestInit): Estudiante | Response {
  const correo = SESIONES.get(new Headers(opciones.headers).get('Authorization')?.slice('Bearer '.length) ?? '')
  if (!correo) return error(401)
  const estudiante = ESTUDIANTES.find((e) => e.id === id)
  return estudiante && (CUENTAS[correo] ?? 'DECE_INCLUSION') === 'DECE_INCLUSION' ? estudiante : error(403)
}

/** OH-19: /ninos/{id}/historial y las demás rutas de esa pantalla. El informe de OH-41 también usa /expedientes. */
function responderFicha(id: string, recurso: string, ruta: string, opciones: RequestInit): Response {
  const estudiante = buscarEstudiante(id, opciones)
  if (estudiante instanceof Response) return estudiante
  if (recurso === 'expedientes' && sinHistorial(estudiante)) return error(403)
  return responderHistorial(estudiante, recurso, new URLSearchParams(ruta.split('?')[1]), AVISO, opciones.body ? JSON.parse(String(opciones.body)) : null)
}

/** OH-41: la voz y los documentos de la pantalla del informe. */
function responderInforme(ruta: string, opciones: RequestInit): Response | Promise<Response> {
  const deNino = ruta.startsWith('ninos/')
  const documento = !deNino && opciones.method === 'POST' ? JSON.parse(String(opciones.body)) as { studentId: string; contenidoBase64: string } : null
  const estudiante = buscarEstudiante(deNino ? ruta.split('/')[1] : documento?.studentId ?? new URLSearchParams(ruta.split('?')[1]).get('studentId'), opciones)
  if (estudiante instanceof Response) return estudiante
  if (deNino) return responderVoz(estudiante)
  return documento ? guardarDocumento(estudiante, documento.contenidoBase64) : listarDocumentos(estudiante)
}

/** OH-46: vista previa e importación. Los estudiantes importados aparecen en el directorio hasta recargar. */
function responderImportar(ruta: string, opciones: RequestInit): Response {
  const correo = SESIONES.get(new Headers(opciones.headers).get('Authorization')?.slice('Bearer '.length) ?? '')
  if (!correo) return error(401)
  if ((CUENTAS[correo] ?? 'DECE_INCLUSION') !== 'DECE_INCLUSION') return error(403)
  return responderImportacion(ruta.endsWith('/confirmar'), opciones, CURSOS, (nuevos) => {
    ESTUDIANTES.push(...nuevos)
    ESTUDIANTES.sort((a, b) => a.alias.localeCompare(b.alias, 'es'))
  })
}

export async function responderPrueba(ruta: string, opciones: RequestInit): Promise<Response> {
  await new Promise((listo) => setTimeout(listo, 300))
  if (!navigator.onLine) throw new TypeError('Sin conexión')
  if (ruta === 'auth/logout') return new Response(null, { status: 204 })
  if (ruta === 'avisos') return Response.json(AVISO)
  if (ruta === 'catalogo') return error(500) // la ayuda en crisis usa su copia local
  const ficha = /^ninos\/([^/?]+)\/(historial|reporte-basico|expedientes|diac|diac\/validar)(?:\?|$)/.exec(ruta)
  if (ficha) return responderFicha(ficha[1], ficha[2], ruta, opciones)
  if (/^(ninos\/[^/?]+\/voz\?modo=libre$|documentos\b)/.test(ruta)) return responderInforme(ruta, opciones)
  if (ruta.startsWith('importaciones/')) return responderImportar(ruta, opciones)
  if (/^(ninos|consentimientos)\b/.test(ruta)) return responderPermisos(ruta, opciones)
  if (/^(cursos|estudiantes)\b/.test(ruta)) return responderDirectorio(ruta, opciones)

  const { correo, clave } = JSON.parse(String(opciones.body)) as { correo: string; clave: string }
  if (clave.length < 12 || clave.length > 128 || !correo.includes('@')) {
    return Response.json({ code: 'ENTRADA_INVALIDA' }, { status: 400 })
  }
  const cuenta = correo.toLowerCase()
  const rol = CUENTAS[cuenta] ?? (CUENTAS_DE_ERROR[cuenta] && 'DECE_INCLUSION')
  if (!rol || clave !== CLAVE) return Response.json({ code: 'NO_AUTENTICADO' }, { status: 401 })
  const token = `prueba.${crypto.randomUUID()}.ficticio`
  SESIONES.set(token, cuenta)
  return Response.json({
    id: rol === 'REPRESENTANTE' ? TITULAR : crypto.randomUUID(),
    rol,
    token,
    vence: new Date(Date.now() + 8 * 3_600_000).toISOString(),
  })
}
