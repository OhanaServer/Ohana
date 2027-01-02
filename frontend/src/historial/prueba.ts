// Modo de prueba de OH-19. Datos ficticios. Solo lo usa src/api/prueba.ts, así que no entra en la compilación.
const FALLOS: Record<number, string> = {
  400: 'ENTRADA_INVALIDA', 401: 'NO_AUTENTICADO', 403: 'ACCESO_DENEGADO', 404: 'NO_ENCONTRADO',
  422: 'CONTEXTO_NO_APTO', 500: 'ERROR_INTERNO', 502: 'BORRADOR_RECHAZADO', 503: 'ANALISIS_NO_DISPONIBLE',
}
const error = (status: number) => Response.json({ code: FALLOS[status] }, { status })

// Cuántos episodios tiene cada alias. Los demás tienen cinco.
const CANTIDADES: Record<string, number> = { Mar: 0, Luna: 250 }
// Lecturas que fallan según el alias. Están en el README.
const LECTURAS_DE_ERROR: Record<string, number> = { 'Río historial': 403, 'Nube historial': 500, 'Lluvia reporte-basico': 500, 'Colibrí diac': 403, 'Bosque diac': 503, 'Cometa diac': 502 }

const ANTES = ['RUIDO', 'RUIDO', 'CAMBIO', 'RUIDO', 'ESPERA']
const CONDUCTAS = ['LLANTO', 'SE_CUBRE_LOS_OIDOS', 'SE_ALEJA', 'OTRA']
const DESPUES = ['PAUSA', 'MENOS_RUIDO', 'ACOMPANAMIENTO']
const EFECTIVIDAD = ['SI', 'PARCIAL', null, 'NO', 'SI']

/** Identificador ficticio propio de cada estudiante: lleva el final del suyo en el segundo grupo y termina en `numero`, de cuatro cifras. */
const idDe = (perfilId: string, numero: number) => perfilId.slice(0, 9) + perfilId.slice(-4) + perfilId.slice(13, -4) + numero

function episodiosDe(perfilId: string, alias: string) {
  return Array.from({ length: CANTIDADES[alias] ?? 5 }, (_, i) => {
    const momento = Date.parse('2026-12-18T15:05:00.000Z') - i * 86_400_000 + (i % 4) * 47 * 60_000
    const efectividad = EFECTIVIDAD[i % EFECTIVIDAD.length]
    const tecnica = i % 2 ? 'HORIZONTE' : 'CIRCULO'
    return {
      perfilId,
      id: idDe(perfilId, 9000 - i),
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

type PedidoDiac = { expedienteId: string; grado: 1 | 2 | 3; campos?: Record<string, string> }

// Texto en el campo Objetivo que provoca cada error al aprobar. Está en el README.
const APROBACIONES_DE_ERROR: Record<string, number> = { 'error datos': 400, 'error sesion': 401, 'error permiso': 403, 'error expediente': 404, 'error servidor': 500 }
/** Última versión de cada expediente. Dura hasta recargar la página. */
const VERSIONES = new Map<string, number>()

// Textos del ejemplo del contrato y de backend/src/services/borrador.ts.
const ADAPTACIONES = {
  1: {
    objetivo: 'Facilitar el acceso a la actividad con el mismo objetivo del grupo.',
    estrategia: 'Acordar un lugar y materiales accesibles antes de iniciar la actividad.',
    evaluacion: 'Registrar si pudo acceder a la consigna con el apoyo elegido.',
  },
  2: {
    objetivo: 'Mantener el objetivo del grupo y ofrecer distintas formas de participar.',
    estrategia: 'Presentar la tarea en pasos breves y modelar el primero.',
    evaluacion: 'Permitir una respuesta oral, visual o práctica con el mismo criterio de logro.',
  },
  3: {
    objetivo: 'Definir con el DECE una destreza prioritaria y un objetivo individual observable.',
    estrategia: 'Dividir la destreza elegida en pasos y acordar los apoyos para cada uno.',
    evaluacion: 'Acordar un criterio individual y documentar los avances en cada paso.',
  },
}
const APOYO = 'Ofrecer un espacio con menos ruido y dejar que el niño decida si desea usarlo.'
const DESCARGAS = 'https://educacion.gob.ec/wp-content/uploads/downloads/'

function borrador({ expedienteId, grado }: PedidoDiac, respaldoLocal: boolean) {
  return {
    estado: 'PENDIENTE_VALIDACION_HUMANA', requiereValidacionHumana: true, exportable: false, editable: true, aprobado: false,
    respaldoLocal, expedienteId, grado,
    observaciones: ['En la mayoría de los registros recientes se señaló ruido antes del episodio.'],
    sugerencias: [APOYO],
    limites: [
      'Requiere validación humana antes de cualquier uso o exportación. Verificar vigencia y pertinencia de las referencias.',
      'Los registros no establecen causas ni permiten diagnosticar o prescribir tratamientos.',
      'Revisar la propuesta con el docente. Los registros pueden incluir situaciones fuera del aula.',
    ],
    referencias: [
      { tema: 'LOEI', fuente: 'Ley Orgánica de Educación Intercultural, edición consultada de 2024, art. 47', url: DESCARGAS + '2024/01/Ley-organica-de-educacion-intercultural-LOEI-reformada.pdf#page=49', revision: 'Comprobar si el apoyo facilita la participación y reduce una barrera del entorno.' },
      { tema: 'DIAC', fuente: 'Acuerdo MINEDUC-ME-2016-00122-A codificado, arts. 12 y 13', url: DESCARGAS + '2022/10/Acuerdo-No-MINEDUC-ME-2016-00122-A_Codificado.pdf#page=6', revision: 'Contrastar el ajuste con la planificación individual aplicable y la planificación del aula.' },
      { tema: 'NEE', fuente: 'Acuerdo MINEDUC-MINEDUC-2023-00084-A, arts. 7 a 9', url: DESCARGAS + '2023/11/MINEDUC-MINEDUC-2023-00084-A.pdf#page=6', revision: 'Revisar la accesibilidad del material y del espacio con el equipo educativo.' },
      { tema: 'SALUD_MENTAL', fuente: 'Ley Orgánica de Salud Mental, Registro Oficial 471 de 2024, p. 8', url: DESCARGAS + '2024/07/LEY-ORGANICA-SALUD-MENTAL.pdf#page=8', revision: 'Valorar el bienestar en el entorno educativo y mantener el alcance pedagógico.' },
    ],
    campos: { ...ADAPTACIONES[grado], apoyo: APOYO },
  }
}

/** Rutas de /ninos/{id} que usa la pantalla del historial. */
export function responderHistorial(perfil: { id: string; alias: string }, recurso: string, consulta: URLSearchParams, aviso: unknown, cuerpo: PedidoDiac | null): Response {
  const { id, alias } = perfil
  const fallo = LECTURAS_DE_ERROR[`${alias} ${recurso}`]
  if (fallo) return error(fallo)
  if (recurso === 'reporte-basico') {
    const cuantos = (e: string | null) => episodiosDe(id, alias).filter((x) => x.efectividad === e).length
    const conteos = { si: cuantos('SI'), parcial: cuantos('PARCIAL'), no: cuantos('NO'), sinValoracion: cuantos(null) }
    // Con Arena, el servidor dice que hay un episodio más de los que entrega.
    const total = conteos.si + conteos.parcial + conteos.no + conteos.sinValoracion + (alias === 'Arena' ? 1 : 0)
    return Response.json({ total, ...conteos })
  }
  const expedientes = Array.from({ length: alias === 'Estrella' ? 0 : alias === 'Luna' ? 2 : 1 }, (_, i) => ({ expedienteId: idDe(id, 8001 + i) }))
  if (recurso === 'expedientes') return Response.json({ expedientes })
  if (recurso === 'diac') {
    if (!cuerpo) return error(400)
    if (!expedientes.some((e) => e.expedienteId === cuerpo.expedienteId)) return error(404)
    if (episodiosDe(id, alias).length === 0) return error(422)
    return Response.json(borrador(cuerpo, alias === 'Luna'))
  }
  if (recurso === 'diac/validar') {
    if (!cuerpo?.campos) return error(400)
    const { expedienteId, grado, campos } = cuerpo
    const pedido = campos.objetivo.toLowerCase()
    if (APROBACIONES_DE_ERROR[pedido]) return error(APROBACIONES_DE_ERROR[pedido])
    const version = (VERSIONES.get(expedienteId) ?? 0) + 1
    VERSIONES.set(expedienteId, version)
    if (pedido === 'error respuesta') throw new TypeError('Respuesta perdida') // se guardó, pero la respuesta no llega
    return Response.json({ expedienteId, grado, campos, estado: 'VALIDADO_DECE', version, validadoEn: new Date().toISOString() }, { status: 201 })
  }
  const limite = Number(consulta.get('limite') ?? 25)
  const desde = Number(consulta.get('desde') ?? 0)
  return Response.json({ episodios: episodiosDe(id, alias).slice(desde, desde + limite), limite, desde, aviso })
}
