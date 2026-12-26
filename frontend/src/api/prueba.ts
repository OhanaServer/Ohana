// Modo de prueba (npm run dev:prueba). Cuentas ficticias que imitan el contrato de OH-12. No entra en la compilación.
const CLAVE = 'ejemplo-ficticio-123'
const CUENTAS: Record<string, string> = {
  'docente@example.test': 'DOCENTE',
  'inclusion@example.test': 'DECE_INCLUSION',
  'familia@example.test': 'REPRESENTANTE',
}

export async function responderPrueba(ruta: string, opciones: RequestInit): Promise<Response> {
  await new Promise((listo) => setTimeout(listo, 300))
  if (!navigator.onLine) throw new TypeError('Sin conexión')
  if (ruta === 'logout') return new Response(null, { status: 204 })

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
