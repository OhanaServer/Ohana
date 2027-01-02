/**
 * Cliente REST tipado de Ohana (OH-25).
 *
 * - Tipos generados desde backend/contracts/openapi.v1.json (npm run api:tipos).
 * - Las lecturas se cancelan y una respuesta tardía nunca pisa al perfil vigente.
 * - Las escrituras continúan al navegar y se detienen cuando termina la sesión.
 * - Los errores llegan a la vista como un estado conocido, sin detalles internos ni datos del niño.
 */
import type { operations } from './esquema'

type Json<O extends keyof operations, S extends number> =
    operations[O]['responses'] extends Record<S, { content: { 'application/json': infer T } }> ? T : never
type Cuerpo<O extends keyof operations> =
    operations[O] extends { requestBody: { content: { 'application/json': infer T } } } ? T : never

export type Perfiles = Json<'listarPerfiles', 200>
export type Perfil = Json<'consultarPerfil', 200>
export type Historial = Json<'historial', 200>
export type ReporteBasico = Json<'reporteBasico', 200>
export type Expedientes = Json<'listarExpedientes', 200>
export type PedidoDiac = Cuerpo<'prepararDiac'>
export type GradoDiac = PedidoDiac['grado']
export type BorradorDiac = Json<'prepararDiac', 200>
export type CamposDiac = BorradorDiac['campos']
export type ValidacionDiac = Cuerpo<'validarDiac'>
export type DiacValidado = Json<'validarDiac', 201>
export type NuevaCrisis = Cuerpo<'registrarCrisis'>
export type CrisisRegistrada = Json<'registrarCrisis', 201>
export type Efectividad = NonNullable<Cuerpo<'cerrarCrisis'>['efectividad']>
export type Catalogo = Json<'catalogo', 200>
export type Recurso = Catalogo['recursos'][number]
export type EstudiantesAsignados = Json<'listarEstudiantesAsignados', 200>
export type Cierre = Json<'cerrarCrisis', 200>
/** Paginación del historial: el contrato acepta limite (1–100) y desde (posición inicial). */
export type PaginaHistorial = { limite?: number; desde?: number }
export type PautasDeAula = Json<'pautasDeAula', 200>
export type RespuestaChat = Json<'consultarChatPedagogico', 200>
export type Dictado = Json<'procesarVozDocente', 200>
export type SeleccionAbc = Extract<Dictado, { abc: unknown }>['abc']
export type Observaciones = Json<'listarObservacionesAula', 200>
export type Observacion = Json<'registrarObservacionAula', 201>
export type Documento = Json<'subirDocumento', 201>['documento']
export type ArchivoImportacion = Cuerpo<'previsualizarImportacion'>
export type VistaImportacion = Json<'previsualizarImportacion', 200>
export type ResultadoImportacion = Json<'confirmarImportacion', 201>

/** Estados que puede mostrar la vista. Nunca incluyen el mensaje del servidor ni datos del niño. */
export type TipoError =
    | 'sin-sesion' // 401
    | 'sin-permiso' // 403
    | 'no-encontrado' // 404
    | 'datos-invalidos' // 400, 413, 422
    | 'conflicto' // 409
    | 'sin-conexion' // fallo de red
    | 'servidor' // 5xx o respuesta inesperada

export class ErrorApi extends Error {
    readonly tipo: TipoError
    readonly traceId?: string
    /** Código HTTP, si hubo respuesta: distingue errores del mismo tipo, como 502 y 503. */
    readonly estado?: number
    /** Un intento anterior de la misma escritura quedó sin respuesta: el servidor pudo haberla guardado. */
    intentoPrevioIncierto = false
    constructor(tipo: TipoError, traceId?: string, estado?: number) {
        super(MENSAJES[tipo])
        this.name = 'ErrorApi'
        this.tipo = tipo
        this.traceId = traceId
        this.estado = estado
    }
}

export const MENSAJES: Record<TipoError, string> = {
    'sin-sesion': 'Tu sesión terminó. Vuelve a iniciar sesión.',
    'sin-permiso': 'No tienes permiso para ver esto.',
    'no-encontrado': 'No encontramos lo que buscas.',
    'datos-invalidos': 'Revisa los datos e inténtalo de nuevo.',
    conflicto: 'Esto ya estaba registrado con otros datos, así que no se guardó de nuevo.',
    'sin-conexion': 'No hay conexión. Lo intentaremos de nuevo.',
    servidor: 'Algo salió mal. Inténtalo en un momento.',
}

function tipoPorEstado(estado: number): TipoError {
    if (estado === 401) return 'sin-sesion'
    if (estado === 403) return 'sin-permiso'
    if (estado === 404) return 'no-encontrado'
    if (estado === 400 || estado === 413 || estado === 422) return 'datos-invalidos'
    if (estado === 409) return 'conflicto'
    return 'servidor'
}

/** Solo se conserva el traceId del cuerpo de error; code y message no llegan a la vista. */
async function leerTraceId(r: Response): Promise<string | undefined> {
    try {
        const cuerpo: unknown = await r.json()
        const id = (cuerpo as { traceId?: unknown } | null)?.traceId
        return typeof id === 'string' ? id : undefined
    } catch {
        return undefined
    }
}

/** Referencia del episodio: se crea una vez y se reusa en cada reintento de la misma crisis. */
export const nuevaClave = () => crypto.randomUUID()

/** Igual que el resto del frontend (sesion.ts, consentimiento.ts). */
export const LIMITE_MS = 15_000
/** Solo para subir archivos: 5 MiB ocupan casi 7 MB en base64 y con datos móviles tardan cerca de un minuto. */
export const LIMITE_SUBIDA_MS = 120_000

const esCantidad = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0

/** Una fila puede traer varios errores: las inválidas se comparan con las filas distintas, no con los errores. */
function esVistaImportacion(v: VistaImportacion | null): v is VistaImportacion {
    return [v?.totalFilas, v?.validas, v?.invalidas, v?.duplicadasEnArchivo, v?.yaRegistradas].every(esCantidad)
        && Array.isArray(v!.errores)
        && v!.errores.every((e) => esCantidad(e?.fila) && typeof e.campo === 'string' && typeof e.codigo === 'string' && typeof e.mensaje === 'string')
        && v!.validas + v!.invalidas === v!.totalFilas
        && new Set(v!.errores.map((e) => e.fila)).size === v!.invalidas
}

export type OpcionesCliente = {
    base?: string
    obtenerToken: () => string | null
    finSesion?: AbortSignal
    onSesionTerminada?: () => void
    fetch?: typeof fetch
}

type Peticion = {
    metodo: 'GET' | 'POST' | 'PUT'
    ruta: string
    cuerpo?: unknown
    /** Dictado en PCM. Se envía tal cual, sin JSON. */
    audio?: ArrayBuffer
    cabeceras?: Record<string, string>
    senal?: AbortSignal
    limiteMs?: number
    /** Token fijo para esta petición. Si no se da, se lee la sesión actual. */
    token?: string | null
}

/** Al terminar la sesión también se cancela el temporizador entre intentos. */
function esperarReintento(ms: number, finSesion?: AbortSignal): Promise<void> {
    return new Promise((listo, rechazar) => {
        if (finSesion?.aborted) return rechazar(new ErrorApi('sin-sesion'))
        const cancelar = () => {
            clearTimeout(temporizador)
            rechazar(new ErrorApi('sin-sesion'))
        }
        const temporizador = setTimeout(() => {
            finSesion?.removeEventListener('abort', cancelar)
            listo()
        }, ms)
        finSesion?.addEventListener('abort', cancelar, { once: true })
    })
}

export function crearCliente({ base = '/api/v1', obtenerToken, finSesion, onSesionTerminada, fetch: f = fetch }: OpcionesCliente) {
    async function pedir<T>({ metodo, ruta, cuerpo, audio, cabeceras, senal, limiteMs = LIMITE_MS, token: fijo }: Peticion): Promise<T> {
        if (finSesion?.aborted) throw new ErrorApi('sin-sesion')
        const token = fijo === undefined ? obtenerToken() : fijo
        const limite = AbortSignal.timeout(limiteMs)
        const senales = [limite]
        if (senal) senales.push(senal)
        if (finSesion) senales.push(finSesion)
        let r: Response
        try {
            r = await f(base + ruta, {
                method: metodo,
                signal: AbortSignal.any(senales),
                // Sin cookies implícitas ni caché del navegador (equipos compartidos, LOPDP). Igual que pedir.ts.
                credentials: 'omit',
                cache: 'no-store',
                headers: {
                    Accept: 'application/json',
                    ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }),
                    ...(audio ? { 'Content-Type': 'audio/pcm' } : {}),
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    ...cabeceras,
                },
                body: audio ?? (cuerpo === undefined ? undefined : JSON.stringify(cuerpo)),
            })
        } catch (e) {
            if (finSesion?.aborted) throw new ErrorApi('sin-sesion')
            // Cancelada por la vista: se propaga tal cual. Si venció el límite, cuenta como sin conexión.
            if (senal?.aborted && !limite.aborted) throw e
            throw new ErrorApi('sin-conexion')
        }
        // Un 401 tardío de otra sesión no puede cerrar la actual.
        if (finSesion?.aborted) throw new ErrorApi('sin-sesion')
        if (r.status === 401 && token && token === obtenerToken()) onSesionTerminada?.()
        if (!r.ok) throw new ErrorApi(tipoPorEstado(r.status), await leerTraceId(r), r.status)
        if (r.status === 204) return undefined as T
        try {
            return (await r.json()) as T
        } catch {
            throw new ErrorApi('servidor')
        }
    }

    const id = (valor: string) => encodeURIComponent(valor)

    /** Una respuesta de otro estudiante no llega a la vista. */
    function soloDe<T extends { student_id: string }>(perfilId: string, r: T): T {
        if (r.student_id !== perfilId) throw new ErrorApi('servidor')
        return r
    }

    /** Lo mismo para las observaciones, que identifican al estudiante con ninoId. */
    function observacionesDe(perfilId: string, lista: Observacion[]): Observacion[] {
        if (lista.some((o) => o.ninoId !== perfilId)) throw new ErrorApi('servidor')
        return lista
    }

    /**
     * Lecturas con "la última gana": cada consulta nueva cancela la anterior del mismo canal
     * y descarta su resultado si llegara igual. Devuelve null cuando la respuesta quedó vieja.
     */
    function canal() {
        let vigente = 0
        let control: AbortController | null = null
        return async function <T>(leer: (senal: AbortSignal) => Promise<T>): Promise<T | null> {
            control?.abort()
            const turno = ++vigente
            const propio = new AbortController()
            control = propio
            try {
                const datos = await leer(propio.signal)
                return turno === vigente ? datos : null
            } catch (e) {
                if (turno !== vigente || propio.signal.aborted) return null
                throw e
            }
        }
    }

    return {
        canal,

        /** Ayuda local sin registro. Es pública: no necesita sesión. */
    catalogo: (senal?: AbortSignal) => pedir<Catalogo>({ metodo: 'GET', ruta: '/catalogo', senal }),

    /** Recursos ordenados para un estudiante (permiso INTERVENCION). */
    catalogoDe: (perfilId: string, senal?: AbortSignal) =>
      pedir<Catalogo>({ metodo: 'GET', ruta: `/ninos/${id(perfilId)}/catalogo`, senal }),

    /** DOCENTE: estudiantes de sus cursos asignados. */
    misEstudiantes: (senal?: AbortSignal) =>
      pedir<EstudiantesAsignados>({ metodo: 'GET', ruta: '/docentes/me/estudiantes', senal }),

    /** Solo pautas de aula autorizadas para el docente: sin historia clínica, informes ni clips. */
    pautasDeAula: (perfilId: string, senal?: AbortSignal) =>
      pedir<PautasDeAula>({ metodo: 'GET', ruta: `/ninos/${id(perfilId)}/pautas`, senal }),

    /** Sugerencia de aula. El servidor no guarda la conversación. */
    chat: async (perfilId: string, consulta: string, senal?: AbortSignal) =>
      soloDe(perfilId, await pedir<RespuestaChat>({ metodo: 'POST', ruta: `/ninos/${id(perfilId)}/chat`, cuerpo: { consulta }, senal })),

    /** Pasa a texto un dictado de hasta 8 s. El texto vuelve editable y no queda registrado. */
    dictar: async (perfilId: string, audio: ArrayBuffer, senal?: AbortSignal) => {
      const r = soloDe(perfilId, await pedir<Dictado>({ metodo: 'POST', ruta: `/ninos/${id(perfilId)}/voz?modo=libre`, audio, senal }))
      if (!('texto' in r)) throw new ErrorApi('servidor')
      return r.texto
    },

    /** Convierte una frase como «ruido llanto pausa» en las tres respuestas. No registra nada. */
    dictarAbc: async (perfilId: string, audio: ArrayBuffer, senal?: AbortSignal) => {
      const r = soloDe(perfilId, await pedir<Dictado>({ metodo: 'POST', ruta: `/ninos/${id(perfilId)}/voz`, audio, senal }))
      if (!('abc' in r)) throw new ErrorApi('servidor')
      return r.abc
    },

    /** Las 25 más recientes primero. */
    observaciones: async (perfilId: string, senal?: AbortSignal) =>
      observacionesDe(perfilId, (await pedir<Observaciones>({ metodo: 'GET', ruta: `/ninos/${id(perfilId)}/observaciones`, senal })).observaciones),

    /** Sin reintento automático: esta ruta no tiene clave de idempotencia y repetir podría duplicar. */
    registrarObservacion: async (perfilId: string, texto: string) =>
      observacionesDe(perfilId, [await pedir<Observacion>({ metodo: 'POST', ruta: `/ninos/${id(perfilId)}/observaciones`, cuerpo: { texto } })])[0],

    listarPerfiles: (senal?: AbortSignal) => pedir<Perfiles>({ metodo: 'GET', ruta: '/ninos', senal }),

        consultarPerfil: (perfilId: string, senal?: AbortSignal) =>
            pedir<Perfil>({ metodo: 'GET', ruta: `/ninos/${id(perfilId)}`, senal }),

        historial: (perfilId: string, senal?: AbortSignal, pagina: PaginaHistorial = {}) => {
            const consulta = new URLSearchParams()
            if (pagina.limite !== undefined) consulta.set('limite', String(pagina.limite))
            if (pagina.desde !== undefined) consulta.set('desde', String(pagina.desde))
            const extra = consulta.size > 0 ? `?${consulta}` : ''
            return pedir<Historial>({ metodo: 'GET', ruta: `/ninos/${id(perfilId)}/historial${extra}`, senal })
        },

        /** Conteos de episodios y valoraciones. No depende de la IA. */
        reporteBasico: (perfilId: string, senal?: AbortSignal) =>
            pedir<ReporteBasico>({ metodo: 'GET', ruta: `/ninos/${id(perfilId)}/reporte-basico`, senal }),

        /** DECE_INCLUSION: identificadores de expedientes, sin notas clínicas. */
        expedientes: (perfilId: string, senal?: AbortSignal) =>
            pedir<Expedientes>({ metodo: 'GET', ruta: `/ninos/${id(perfilId)}/expedientes`, senal }),

        /** Borrador DIAC. El servidor no lo guarda. Se descarta si no corresponde a lo pedido. */
        prepararDiac: async (perfilId: string, pedido: PedidoDiac, senal?: AbortSignal) => {
            const r = await pedir<BorradorDiac>({ metodo: 'POST', ruta: `/ninos/${id(perfilId)}/diac`, cuerpo: pedido, senal })
            if (r.expedienteId !== pedido.expedienteId || r.grado !== pedido.grado || r.estado !== 'PENDIENTE_VALIDACION_HUMANA') throw new ErrorApi('servidor')
            return r
        },

        /**
         * Aprobación humana del DIAC. Cada envío crea otra versión y no hay clave de idempotencia:
         * se envía una sola vez, sin reintento automático. Navegar a otra vista no la cancela.
         */
        validarDiac: async (perfilId: string, datos: ValidacionDiac) => {
            const r = await pedir<DiacValidado>({ metodo: 'POST', ruta: `/ninos/${id(perfilId)}/diac/validar`, cuerpo: datos })
            // Solo cuenta como validado si el servidor lo confirma con su versión y su fecha.
            if (r?.estado !== 'VALIDADO_DECE' || r.expedienteId !== datos.expedienteId || r.grado !== datos.grado
                || !(r.version > 0) || Number.isNaN(Date.parse(r.validadoEn)) || !r.campos) throw new ErrorApi('servidor')
            return r
        },

        /**
         * Registra un episodio. Navegar a otra vista no cancela la escritura.
         * Reintenta ante fallos de red o 5xx con la MISMA clave, para que no se duplique el registro.
         * La vista crea la clave una vez por episodio (nuevaClave) y la reusa si el docente reintenta.
         * Los reintentos van con la identidad del primer intento: si la sesión cambió entre medio,
         * se detienen, para no atribuir el episodio a otro adulto ni duplicarlo.
         */
        async registrarCrisis(datos: NuevaCrisis, clave: string, opciones: { intentos?: number } = {}) {
            const intentos = Math.max(1, opciones.intentos ?? 3)
            const token = obtenerToken()
            if (!token) throw new ErrorApi('sin-sesion')
            for (let n = 1; ; n++) {
                // Solo se repite tras un fallo de red o 5xx, así que desde el segundo intento el anterior es incierto.
                if (n > 1 && obtenerToken() !== token) throw new ErrorApi('sin-sesion')
                try {
                    const r = await pedir<CrisisRegistrada>({
                        metodo: 'POST',
                        ruta: '/crisis',
                        cuerpo: datos,
                        cabeceras: { 'Idempotency-Key': clave },
                        token,
                    })
                    return r
                } catch (e) {
                    const reintentable = e instanceof ErrorApi && (e.tipo === 'sin-conexion' || e.tipo === 'servidor')
                    if (e instanceof ErrorApi) e.intentoPrevioIncierto = n > 1
                    if (!reintentable || n >= intentos) throw e
                    await esperarReintento(400 * 2 ** (n - 1), finSesion)
                }
            }
        },

        /**
         * Cierra el episodio una sola vez, con valoración o sin ella (null).
         * Repetir el mismo cierre no lo duplica; cambiarlo devuelve un conflicto.
         */
        cerrar: (perfilId: string, episodioId: string, efectividad: Efectividad | null) =>
            pedir<Cierre>({
                metodo: 'PUT',
                ruta: `/ninos/${id(perfilId)}/crisis/${id(episodioId)}/cierre`,
                cuerpo: { efectividad },
            }),

        /** DECE_INCLUSION: documentos de un estudiante, sin su contenido. El sha256 permite reconocer uno ya guardado. */
        documentos: async (perfilId: string, senal?: AbortSignal): Promise<Documento[]> => {
            const { documentos } = await pedir<Json<'listarDocumentos', 200>>({ metodo: 'GET', ruta: `/documentos?studentId=${id(perfilId)}`, senal })
            if (!Array.isArray(documentos) || documentos.some((d) => d.studentId !== perfilId)) throw new ErrorApi('servidor')
            return documentos
        },

        /**
         * Guarda un PDF. Se envía una sola vez, sin reintento automático: la ruta no tiene clave de
         * idempotencia y repetir podría duplicarlo.
         */
        subirDocumento: async (perfilId: string, contenidoBase64: string, senal?: AbortSignal): Promise<Documento> => {
            const r = await pedir<Json<'subirDocumento', 201>>({
                metodo: 'POST',
                ruta: '/documentos',
                cuerpo: { studentId: perfilId, contentType: 'application/pdf', contenidoBase64 },
                senal,
                limiteMs: LIMITE_SUBIDA_MS,
            })
            if (r?.documento?.studentId !== perfilId) throw new ErrorApi('servidor')
            return r.documento
        },

        /** DECE_INCLUSION: revisa un archivo de estudiantes. No guarda nada. */
        previsualizarImportacion: async (archivo: ArchivoImportacion, senal?: AbortSignal): Promise<VistaImportacion> => {
            const r = await pedir<VistaImportacion | null>({
                metodo: 'POST',
                ruta: '/importaciones/estudiantes/vista-previa',
                cuerpo: archivo,
                senal,
                limiteMs: LIMITE_SUBIDA_MS,
            })
            if (!esVistaImportacion(r)) throw new ErrorApi('servidor')
            return r
        },

        /**
         * Importa todo el archivo o nada. Se envía una sola vez, sin reintento automático: la vista conserva
         * la clave y los bytes, y con ellos la persona puede repetir sin duplicar. Navegar no la cancela.
         */
        confirmarImportacion: async (archivo: ArchivoImportacion, clave: string): Promise<ResultadoImportacion> => {
            const r = await pedir<ResultadoImportacion | null>({
                metodo: 'POST',
                ruta: '/importaciones/estudiantes/confirmar',
                cuerpo: archivo,
                cabeceras: { 'Idempotency-Key': clave },
                limiteMs: LIMITE_SUBIDA_MS,
            })
            if (typeof r?.reintento !== 'boolean' || !esCantidad(r.aceptados) || !esCantidad(r.yaRegistrados)) throw new ErrorApi('servidor')
            return r
        },
    }
}

export type ClienteOhana = ReturnType<typeof crearCliente>
