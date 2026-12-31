// Modo de prueba de OH-19. Datos ficticios. Solo lo usa src/api/prueba.ts, así que no entra en la compilación.
const FALLOS: Record<number, string> = {
  400: 'ENTRADA_INVALIDA', 401: 'NO_AUTENTICADO', 403: 'ACCESO_DENEGADO', 404: 'NO_ENCONTRADO',
  422: 'CONTEXTO_NO_APTO', 500: 'ERROR_INTERNO', 502: 'BORRADOR_RECHAZADO', 503: 'ANALISIS_NO_DISPONIBLE',
}
const error = (status: number) => Response.json({ code: FALLOS[status] }, { status })

// Cuántos episodios tiene cada alias. Los demás tienen cinco.
const CANTIDADES: Record<string, number> = { Mar: 0, Luna: 250 }
// Lecturas que fallan según el alias. Están en el README.
const LECTURAS_DE_ERROR: Record<string, number> = { 'Río historial': 403, 'Nube historial': 500 }

const ANTES = ['RUIDO', 'RUIDO', 'CAMBIO', 'RUIDO', 'ESPERA']
const CONDUCTAS = ['LLANTO', 'SE_CUBRE_LOS_OIDOS', 'SE_ALEJA', 'OTRA']
const DESPUES = ['PAUSA', 'MENOS_RUIDO', 'ACOMPANAMIENTO']
const EFECTIVIDAD = ['SI', 'PARCIAL', null, 'NO', 'SI']

function episodiosDe(perfilId: string, alias: string) {
  return Array.from({ length: CANTIDADES[alias] ?? 5 }, (_, i) => {
    const momento = Date.parse('2026-12-18T15:05:00.000Z') - i * 26 * 3_600_000
    const efectividad = EFECTIVIDAD[i % EFECTIVIDAD.length]
    const tecnica = i % 2 ? 'HORIZONTE' : 'CIRCULO'
    return {
      perfilId,
      id: perfilId.slice(0, -4) + String(9000 - i),
      antecedente: ANTES[i % ANTES.length],
      conducta: CONDUCTAS[i % CONDUCTAS.length],
      consecuencia: DESPUES[i % DESPUES.length],
      momento: new Date(momento).toISOString(),
      tecnica,
      video: `/api/v1/videos/${tecnica.toLowerCase()}.mp4`,
      efectividad,
      valoradaEn: efectividad && new Date(momento + 180_000).toISOString(),
    }
  })
}

/** Rutas de /ninos/{id} que usa la pantalla del historial. */
export function responderHistorial(perfil: { id: string; alias: string }, recurso: string, consulta: URLSearchParams, aviso: unknown): Response {
  const { id, alias } = perfil
  const fallo = LECTURAS_DE_ERROR[`${alias} ${recurso}`]
  if (fallo) return error(fallo)
  const limite = Number(consulta.get('limite') ?? 25)
  const desde = Number(consulta.get('desde') ?? 0)
  return Response.json({ episodios: episodiosDe(id, alias).slice(desde, desde + limite), limite, desde, aviso })
}
