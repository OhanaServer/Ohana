// Modo de prueba (npm run dev:prueba). Datos ficticios que imitan backend/contracts/openapi.v1.json. No entra en la compilación.
const CLAVE = 'ejemplo-ficticio-123'
const CUENTAS: Record<string, string> = {
  'docente@example.test': 'DOCENTE',
  'inclusion@example.test': 'DECE_INCLUSION',
  'familia@example.test': 'REPRESENTANTE',
}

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

export async function responderPrueba(ruta: string, opciones: RequestInit): Promise<Response> {
  await new Promise((listo) => setTimeout(listo, 300))
  if (!navigator.onLine) throw new TypeError('Sin conexión')
  if (ruta === 'auth/logout') return new Response(null, { status: 204 })
  if (ruta === 'avisos') return Response.json(AVISO)
  if (/^(ninos|consentimientos)\b/.test(ruta)) return responderPermisos(ruta, opciones)

  const { correo, clave } = JSON.parse(String(opciones.body)) as { correo: string; clave: string }
  if (clave.length < 12 || clave.length > 128 || !correo.includes('@')) {
    return Response.json({ code: 'ENTRADA_INVALIDA' }, { status: 400 })
  }
  const rol = CUENTAS[correo.toLowerCase()]
  if (!rol || clave !== CLAVE) return Response.json({ code: 'NO_AUTENTICADO' }, { status: 401 })
  return Response.json({
    id: rol === 'REPRESENTANTE' ? TITULAR : crypto.randomUUID(),
    rol,
    token: `prueba.${crypto.randomUUID()}.ficticio`,
    vence: new Date(Date.now() + 8 * 3_600_000).toISOString(),
  })
}
