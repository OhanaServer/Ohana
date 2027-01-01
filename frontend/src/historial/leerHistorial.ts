import { ErrorApi, type ClienteOhana } from '../api/cliente'
import type { Episodio } from './textos'

const POR_PAGINA = 100 // máximo del contrato

/**
 * Lee todas las páginas. Si llega un episodio nuevo durante la lectura, los demás se corren
 * y alguno vuelve a aparecer en la página siguiente: se reconoce por su id y no se repite.
 */
export async function leerHistorial(cliente: ClienteOhana, perfilId: string, senal: AbortSignal): Promise<Episodio[]> {
  const porId = new Map<string, Episodio>()
  for (let desde = 0; ; desde += POR_PAGINA) {
    const { episodios } = await cliente.historial(perfilId, senal, { limite: POR_PAGINA, desde })
    // Un episodio de otro estudiante no llega a la vista.
    if (episodios.some((e) => e.perfilId !== perfilId)) throw new ErrorApi('servidor')
    const antes = porId.size
    for (const e of episodios) if (!porId.has(e.id)) porId.set(e.id, e)
    if (episodios.length < POR_PAGINA) break
    // Una página llena sin nada nuevo no avanza: es una respuesta inesperada.
    if (porId.size === antes) throw new ErrorApi('servidor')
  }
  return [...porId.values()].sort((a, b) => Date.parse(b.momento) - Date.parse(a.momento))
}
