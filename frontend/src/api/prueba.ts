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
const familiaId = '00000000-0000-4000-8000-000000000003'
const NINOS = [
  { alias: 'Sol', edad: 6, id: '00000000-0000-4000-8000-000000000001', familiaId },
  { alias: 'Mar', edad: 4, id: '00000000-0000-4000-8000-000000000002', familiaId },
]

export async function responderPrueba(ruta: string, opciones: RequestInit): Promise<Response> {
  await new Promise((listo) => setTimeout(listo, 300))
  if (!navigator.onLine) throw new TypeError('Sin conexión')
  if (ruta === 'auth/logout') return new Response(null, { status: 204 })
  if (ruta === 'avisos') return Response.json(AVISO)
  if (ruta === 'ninos') {
    if (!new Headers(opciones.headers).get('Authorization')) return Response.json({ code: 'NO_AUTENTICADO' }, { status: 401 })
    return Response.json({ perfiles: NINOS, aviso: AVISO })
  }

  const { correo, clave } = JSON.parse(String(opciones.body)) as { correo: string; clave: string }
  if (clave.length < 12 || clave.length > 128 || !correo.includes('@')) {
    return Response.json({ code: 'ENTRADA_INVALIDA' }, { status: 400 })
  }
  const rol = CUENTAS[correo.toLowerCase()]
  if (!rol || clave !== CLAVE) return Response.json({ code: 'NO_AUTENTICADO' }, { status: 401 })
  return Response.json({
    id: crypto.randomUUID(),
    rol,
    token: `prueba.${crypto.randomUUID()}.ficticio`,
    vence: new Date(Date.now() + 8 * 3_600_000).toISOString(),
  })
}
