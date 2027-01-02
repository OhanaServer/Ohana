import { z } from 'zod';
import { errores, type EstadoError } from '../controllers/errores';
import * as dto from '../dtos/requests';
import {
  accionesAuditoria, resultadosAuditoria, roles, rolesInstitucionales, rolesV1,
  tiposDocumentoPermitidos, tramos, valoraciones,
} from '../entities/domain';
import { aviso, avisoAnalisis, avisoAnalisisExterno } from '../services/perfiles.service';
import * as ej from './ejemplos';

const fecha = z.iso.datetime();
const adulto = z.strictObject({ id: dto.uuid, rol: z.enum(rolesV1) });
const sesion = adulto.extend({ token: z.string().min(1), vence: fecha });
const institucional = sesion.extend({ rol: z.enum(rolesInstitucionales) });
const curso = z.strictObject({ id: dto.uuid, nombre: z.string(), age_segment: z.enum(tramos) });
const docente = z.strictObject({ id: dto.uuid, nombre: z.string().nullable() });
const estudiante = z.strictObject({
  id: dto.uuid, alias: z.string(), cursoId: dto.uuid, cursoNombre: z.string(),
});
const estudiantes = z.strictObject({ estudiantes: z.array(estudiante) });
const pautas = z.strictObject({ pautas: z.array(z.strictObject({ materia: z.string().nullable(), pauta: z.string() })) });
const avisos = z.strictObject({
  version: z.string(), alcance: z.string(), acceso: z.string(), retiro: z.string(),
  finalidades: z.strictObject({ REGISTRO_ABC: z.string(), INTERVENCION: z.string(), HISTORIAL: z.string() }),
});
const perfil = dto.perfil.extend({ id: dto.uuid, familiaId: dto.uuid });
const ficha = z.strictObject({ perfil, aviso: avisos });
const constancia = dto.consentimiento.extend({ autorizanteId: dto.uuid, momento: fecha });
const video = z.string().regex(/^\/api\/v1\/videos\/[\w.-]+\.mp4$/);
const recurso = z.strictObject({ tecnica: z.string().min(1), video, guia: z.string().min(1) });
const catalogo = z.strictObject({ recursos: z.array(recurso), aviso: avisos });
const episodio = dto.seleccion.extend({
  id: dto.uuid, momento: fecha, tecnica: recurso.shape.tecnica, video,
  efectividad: z.enum(valoraciones).nullable(), valoradaEn: fecha.nullable(),
});
const historial = z.strictObject({
  episodios: z.array(episodio), limite: z.int().min(1).max(100), desde: z.int().nonnegative(), aviso: avisos,
});

const avisoLocal = z.strictObject({
  version: z.string(), finalidad: z.literal('ANALISIS_LOCAL'), alcance: z.string(), acceso: z.string(), retiro: z.string(),
});
const constanciaLocal = dto.permisoAnalisis.extend({
  perfilId: dto.uuid, autorizanteId: dto.uuid, finalidad: avisoLocal.shape.finalidad, momento: fecha,
});
const avisoExterno = z.strictObject({
  version: z.string(), finalidad: z.literal('ANALISIS_EXTERNO_IA'), alcance: z.string(), acceso: z.string(), retiro: z.string(),
});
const constanciaExterna = dto.permisoAnalisis.extend({
  perfilId: dto.uuid, autorizanteId: dto.uuid, finalidad: avisoExterno.shape.finalidad, momento: fecha,
});
const cantidad = z.int().nonnegative();
const reporte = z.strictObject({ total: cantidad, si: cantidad, parcial: cantidad, no: cantidad, sinValoracion: cantidad });
const textos = z.array(z.string().min(1)).min(1);
const borrador = z.strictObject({
  estado: z.literal('PENDIENTE_VALIDACION_HUMANA'),
  requiereValidacionHumana: z.literal(true), exportable: z.literal(false),
  observaciones: textos, sugerencias: textos, limites: textos,
  referencias: z.array(z.strictObject({
    tema: z.enum(['LOEI','DIAC','NEE','SALUD_MENTAL']), fuente: z.string(), url: z.url(), revision: z.string(),
  })).length(4),
});
const documentoPrivado = z.strictObject({
  id: dto.uuid,
  studentId: dto.uuid.nullable(),
  contentType: z.enum(tiposDocumentoPermitidos),
  sizeBytes: z.int().positive().max(5 * 1024 * 1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: fecha,
});
const errorFila = z.strictObject({
  fila: z.int().positive(),
  campo: z.string().min(1),
  codigo: z.string().min(1),
  mensaje: z.string().min(1),
});
const vistaPreviaImportacion = z.strictObject({
  totalFilas: cantidad,
  validas: cantidad,
  invalidas: cantidad,
  duplicadasEnArchivo: cantidad,
  yaRegistradas: cantidad,
  errores: z.array(errorFila),
});
const resultadoImportacion = z.strictObject({
  importId: dto.uuid,
  reintento: z.boolean(),
  aceptados: cantidad,
  yaRegistrados: cantidad,
});
const registroAuditoria = z.strictObject({
  id: dto.uuid,
  fecha,
  accion: z.enum(accionesAuditoria),
  resultado: z.enum(resultadosAuditoria),
  referenciaAuditoria: dto.uuid,
  actorId: dto.uuid.nullable(),
  rol: z.enum(roles).nullable(),
});
const resultadoSupresionArco = z.strictObject({
  suprimido: z.literal(true),
  referenciaAuditoria: dto.uuid,
  eliminados: z.strictObject({
    diacValidaciones: cantidad,
    expedientesClinicos: cantidad,
    pautasAula: cantidad,
    observacionesAula: cantidad,
    episodiosAbc: cantidad,
    documentos: cantidad,
    importacionesMapa: cantidad,
    consentimientos: cantidad,
    perfiles: cantidad,
    objetosMinio: cantidad,
  }),
});
const resultadoDiac = borrador.extend({
  expedienteId: dto.uuid,
  grado: dto.diac.shape.grado, editable: z.literal(true), aprobado: z.literal(false), respaldoLocal: z.boolean(),
  campos: dto.validacionDiac.shape.campos,
});
const validado = dto.validacionDiac.omit({ aprobado: true }).extend({
  estado: z.literal('VALIDADO_DECE'), version: z.int().positive(), validadoEn: fecha,
});
const observacion = dto.observacion.extend({ id: dto.uuid, ninoId: dto.uuid, autorId: dto.uuid, fecha });
const resultadoVoz = z.xor([
  z.strictObject({
    student_id: dto.uuid, abc: dto.seleccion.omit({ perfilId: true }),
    requiereValidacionHumana: z.literal(true), registrado: z.literal(false),
  }).meta({ description: 'Sin parámetro de modo. Selección ABC para revisar.', examples: [ej.voz] }),
  z.strictObject({
    student_id: dto.uuid, texto: dto.textoAula, editable: z.literal(true), registrado: z.literal(false),
  }).meta({ description: 'Solo con modo=libre. Revisar el texto antes de guardarlo.', examples: [ej.vozLibre] }),
]);
const cuerpoVoz = {
  description: 'Dictado del adulto. PCM firmado de 16 bits little-endian, mono, 16000 Hz, de 2 a 256000 bytes pares (8 s), sin contenedor ni base64. Ejemplo ABC «ruido llanto pausa».',
  content: { 'audio/pcm': { schema: { type: 'string', format: 'binary' } } },
};

function schema(tipo: z.ZodType) {
  const json = z.toJSONSchema(tipo, { io: 'input' });
  delete json.$schema;
  return json;
}

function json(tipo: z.ZodType, example: unknown) {
  return { content: { 'application/json': { schema: schema(tipo), example } } };
}

function parametro(name: string, location: 'query' | 'path' | 'header', tipo: z.ZodType,
  example: string, required = false) {
  return { name, in: location, required, schema: schema(tipo), example };
}

const id = parametro('id', 'path', dto.uuid, ej.perfilId, true);
const episodioId = parametro('episodioId', 'path', dto.uuid, ej.episodioId, true);
const consulta = parametro('perfilId', 'query', dto.consultaPerfil.shape.perfilId, ej.perfilId, true);
const fallos = Object.fromEntries(Object.entries(errores).map(([estado, [code, message]]) => [
  'Error' + estado, {
    description: message,
    ...json(z.strictObject({ code: z.literal(code), message: z.literal(message), traceId: dto.uuid }),
      { code, message, traceId: ej.traceId }),
  },
]));

function erroresDe(...estados: EstadoError[]) {
  return Object.fromEntries(estados.map(n => [n, { $ref: '#/components/responses/Error' + n }]));
}

type Opciones = {
  publico?: boolean; body?: ReturnType<typeof json> | typeof cuerpoVoz; status?: number;
  parametros?: ReturnType<typeof parametro>[]; errores?: EstadoError[];
};

function operacion(operationId: string, summary: string, respuesta: ReturnType<typeof json> | null,
  opciones: Opciones = {}) {
  const { publico, body, status = 200, parametros } = opciones;
  const fallos: EstadoError[] = [500, ...(opciones.errores ?? [])];
  if (!publico) fallos.push(401, 403);
  if (body) fallos.push(400, 413);
  if (parametros) fallos.push(400);
  return {
    operationId, summary, security: publico ? [] : [{ bearer: [] }],
    parameters: parametros,
    requestBody: body && { required: true, ...body },
    responses: {
      [status]: { description: status === 204 ? 'Sesión cerrada, sin cuerpo' : 'Operación correcta', ...respuesta },
      ...erroresDe(...fallos),
    },
  };
}

const mp4 = { description: 'MP4 local', content: { 'video/mp4': { schema: { type: 'string', format: 'binary' } } } };
const ejemploFicha = { perfil: ej.perfil, aviso };

export const documento = {
  openapi: '3.1.0',
  info: {
    title: 'Ohana · Core ABC', version: '2.0.0',
    description: aviso.alcance + ' Ejemplos ficticios. Un perfil ajeno o inexistente produce la misma denegación.',
  },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT',
      description: 'JWT emitido por POST /auth/login o POST /auth/institucional. El cierre revoca la sesión.' } },
    responses: fallos,
  },
  paths: {
    '/ninos/{id}/voz': { post: operacion('procesarVozDocente',
      'ABC por defecto para DOCENTE con INTERVENCION. Con modo=libre admite también DECE_INCLUSION con HISTORIAL. Audio en RAM y texto sin guardar.',
      json(resultadoVoz, ej.voz), {
        parametros: [id, parametro('modo', 'query', dto.consultaVoz.shape.modo.unwrap(), 'libre')],
        body: cuerpoVoz, errores: [422, 503],
      }) },
    '/ninos/{id}/observaciones': {
      post: operacion('registrarObservacionAula',
        'Guardar texto revisado. DOCENTE asignado con INTERVENCION o DECE_INCLUSION con HISTORIAL. Autor, institución y fecha se determinan en el servidor.',
        json(observacion, ej.observacion), {
          parametros: [id], body: json(dto.observacion, { texto: ej.observacion.texto }), status: 201,
        }),
      get: operacion('listarObservacionesAula',
        'DOCENTE asignado con INTERVENCION o DECE_INCLUSION con HISTORIAL. Más recientes primero. Por defecto limite=25 y desde=0.',
        json(z.strictObject({ observaciones: z.array(observacion) }), { observaciones: [ej.observacion] }),
        { parametros: [id, parametro('limite', 'query', dto.pagina.shape.limite.unwrap(), '25'),
          parametro('desde', 'query', dto.pagina.shape.desde.unwrap(), '0')] }),
    },
    '/ninos/{id}/expedientes': { get: operacion('listarExpedientes',
      'DECE_INCLUSION con HISTORIAL. Identificadores para el DIAC del estudiante, sin notas clínicas. Una lista vacía indica que aún no hay expediente.',
      json(z.strictObject({ expedientes: z.array(z.strictObject({ expedienteId: dto.uuid })) }),
        { expedientes: [{ expedienteId: ej.expedienteId }] }), { parametros: [id] }) },
    '/ninos/{id}/chat': { post: operacion('consultarChatPedagogico',
      'DOCENTE con INTERVENCION. Apoyo local para llanto, frustración, bloqueo, ruido, transiciones, turnos o pausas. Ante una intención desconocida pide aclaración. Sin memoria entre solicitudes.',
      json(z.strictObject({ student_id: dto.uuid, respuesta: z.string().min(1), requiereValidacionHumana: z.literal(true) }),
        { student_id: ej.perfilId, respuesta: ej.borrador.sugerencias[0], requiereValidacionHumana: true }),
      { parametros: [id], body: json(dto.chat, { consulta: '¿Qué puedo probar si hay ruido?' }), errores: [502, 503] }) },
    '/ninos/{id}/diac': { post: operacion('prepararDiac',
      'DECE_INCLUSION con HISTORIAL y permiso del motor. Usa expedienteId de GET /ninos/{id}/expedientes y verifica mayoría ABC. Solo ante fallo externo hay respaldo con ANALISIS_LOCAL vigente. Editar antes de validar.',
      json(resultadoDiac, ej.diac), { parametros: [id], body: json(dto.diac, { expedienteId: ej.expedienteId, grado: 2 }),
        errores: [404, 422, 502, 503] }) },
    '/ninos/{id}/diac/validar': { post: operacion('validarDiac',
      'Solo DECE_INCLUSION con HISTORIAL y permiso de análisis vigente. Confirmación humana explícita. Cada envío crea una versión nueva del expediente y conserva las anteriores.',
      json(validado, ej.diacValidado),
      { parametros: [id], body: json(dto.validacionDiac, ej.validacionDiac), status: 201, errores: [404] }) },
    '/ninos/{id}/crisis/tres-toques': { put: operacion('cerrarTresToques',
      'Registrar y cerrar una vez con INTERVENCION, sin voz ni IA. Reusar la clave del intento incluso tras POST /crisis. Cambios en ABC o cierre producen 409.',
      json(z.strictObject({ episodio: episodio.extend({ cerradoEn: fecha }), aviso: avisos }),
        { episodio: ej.sinValoracion, aviso }),
      { parametros: [id, parametro('Idempotency-Key', 'header', dto.uuid, ej.claveReenvio, true)],
        body: json(dto.tresToques, { ...ej.voz.abc, efectividad: null }), errores: [404, 409] }) },
    '/ninos/{id}/consentimiento-analisis': {
      get: operacion('consultarPermisoAnalisis', 'El titular consulta el aviso y las decisiones de análisis local.',
        json(z.strictObject({ aviso: avisoLocal, decisiones: z.array(constanciaLocal) }),
          { aviso: avisoAnalisis, decisiones: [ej.constanciaAnalisis] }), { parametros: [id] }),
      post: operacion('decidirPermisoAnalisis', 'El titular autoriza, rechaza o retira el análisis local. Aceptar requiere HISTORIAL vigente.',
        json(z.strictObject({ aviso: avisoLocal, constancia: constanciaLocal }),
          { aviso: avisoAnalisis, constancia: ej.constanciaAnalisis }),
        { parametros: [id], body: json(dto.permisoAnalisis, ej.decisionAnalisis), status: 201, errores: [409] }),
    },
    '/ninos/{id}/consentimiento-analisis-externo': {
      get: operacion('consultarPermisoAnalisisExterno',
        'El titular consulta el aviso y las decisiones opcionales de envío externo anonimizado.',
        json(z.strictObject({ aviso: avisoExterno, decisiones: z.array(constanciaExterna) }),
          { aviso: avisoAnalisisExterno, decisiones: [ej.constanciaAnalisisExterno] }), { parametros: [id] }),
      post: operacion('decidirPermisoAnalisisExterno',
        'El titular autoriza, rechaza o retira el envío externo anonimizado (ANALISIS_EXTERNO_IA). Aceptar requiere HISTORIAL vigente y es independiente de ANALISIS_LOCAL.',
        json(z.strictObject({ aviso: avisoExterno, constancia: constanciaExterna }),
          { aviso: avisoAnalisisExterno, constancia: ej.constanciaAnalisisExterno }),
        { parametros: [id], body: json(dto.permisoAnalisis, ej.decisionAnalisisExterno), status: 201, errores: [409] }),
    },
    '/ninos/{id}/analisis': { post: operacion('prepararBorrador',
      'Psicología o DECE con HISTORIAL y ANALISIS_LOCAL (motor local) o ANALISIS_EXTERNO_IA (IA_PROVIDER=gemini). Solo admite el ámbito del borrador. Sin texto libre ni adjuntos.',
      json(borrador, ej.borrador),
      { parametros: [id], body: json(dto.analisis, { ambito: 'AULA' }), errores: [422, 502, 503] }) },
    '/ninos/{id}/reporte-basico': { get: operacion('reporteBasico',
      'Conteos de episodios y valoraciones con permiso HISTORIAL, independientes del análisis.',
      json(reporte, { total: 5, si: 2, parcial: 1, no: 1, sinValoracion: 1 }), { parametros: [id] }) },
    '/auth/registro': { post: operacion('registrar', 'Registrar adulto', json(adulto, ej.adulto), {
      publico: true, body: json(dto.registro, { ...ej.login, rol: 'FAMILIA' }), status: 201, errores: [409],
    }) },
    '/auth/login': { post: operacion('iniciarSesion', 'Iniciar sesión de familia, docente o psicólogo',
      json(sesion, ej.sesion),
      { publico: true, body: json(dto.login, ej.login), errores: [401] }) },
    '/auth/institucional': { post: operacion('iniciarSesionInstitucional',
      'Autenticar representante, docente o DECE/Inclusión de esta institución. El servidor determina el rol.',
      json(institucional, { ...ej.sesion, rol: 'REPRESENTANTE' }),
      { publico: true, body: json(dto.login, ej.login), errores: [401] }) },
    '/auth/logout': { post: operacion('cerrarSesion', 'Cerrar la sesión actual', null, { status: 204 }) },
    '/avisos': { get: operacion('avisoVigente', 'Consultar versión, alcance, finalidades, acceso y retiro',
      json(avisos, aviso), { publico: true }) },
    '/cursos': { get: operacion('listarCursos', 'DECE_INCLUSION · Cursos y tramos de la institución.',
      json(z.strictObject({ cursos: z.array(curso) }), { cursos: [ej.curso] }), { errores: [400] }) },
    '/docentes': { get: operacion('listarDocentes',
      'DECE_INCLUSION · Docentes de la institución. El nombre es null si aún no se ha registrado.',
      json(z.strictObject({ docentes: z.array(docente) }), { docentes: [ej.docente] }), { errores: [400] }) },
    '/estudiantes': { get: operacion('listarEstudiantes',
      'DECE_INCLUSION · Todos los cursos o solo el indicado. Curso ajeno o inexistente devuelve 403.',
      json(estudiantes, { estudiantes: [ej.estudiante] }), {
        parametros: [parametro('cursoId', 'query', dto.consultaEstudiantes.shape.cursoId.unwrap(), ej.curso.id)],
      }) },
    '/docentes/me/estudiantes': { get: operacion('listarEstudiantesAsignados',
      'DOCENTE · Estudiantes de los cursos asignados a la sesión, sin duplicar por materia. No admite parámetros.',
      json(estudiantes, { estudiantes: [ej.estudiante] }), { errores: [400] }) },
    '/ninos': {
      get: operacion('listarPerfiles', 'Listar perfiles propios vigentes',
        json(z.strictObject({ perfiles: z.array(perfil), aviso: avisos }), { perfiles: [ej.perfil], aviso })),
      post: operacion('crearPerfil', 'Crear un perfil con aceptación de REGISTRO_ABC',
        json(ficha, ejemploFicha), {
          body: json(dto.nuevoPerfil, { ...ej.datos, consentimiento: ej.decision }), status: 201, errores: [409],
        }),
    },
    '/ninos/{id}': {
      get: operacion('consultarPerfil', 'Consultar perfil familiar', json(ficha, ejemploFicha), { parametros: [id] }),
      put: operacion('actualizarPerfil', 'Actualizar perfil familiar', json(ficha, ejemploFicha),
        { parametros: [id], body: json(dto.perfil, ej.datos) }),
    },
    '/ninos/{id}/pautas': { get: operacion('pautasDeAula',
      'Pautas autorizadas para el docente asignado y su materia con permiso vigente de INTERVENCION.',
      json(pautas, { pautas: [{ materia: 'Arte', pauta: 'Mostrar una imagen.' }] }), { parametros: [id] }) },
    '/consentimientos': {
      get: operacion('consultarDecisiones', 'Consultar decisiones como titular, incluso tras un retiro',
        json(z.strictObject({ decisiones: z.array(constancia), aviso: avisos }), { decisiones: [ej.constancia], aviso }),
        { parametros: [consulta] }),
      post: operacion('decidir', 'Aceptar, rechazar o retirar por finalidad, destinatario y versión del aviso',
        json(z.strictObject({ constancia, aviso: avisos }), { constancia: ej.constancia, aviso }),
        { body: json(dto.consentimiento, ej.permiso), status: 201, errores: [409] }),
    },
    '/autorizaciones': { get: operacion('consultarAutorizaciones',
      'Consultar solo los permisos efectivos de la sesión. Sin permisos vigentes se devuelve 403.',
      json(z.strictObject({ intervencion: z.boolean(), historial: z.boolean() }),
        { intervencion: false, historial: true }), { parametros: [consulta] }) },
    '/crisis': { post: operacion('registrarCrisis',
      'Registrar ABC con permiso INTERVENCION. Reutilizar Idempotency-Key con datos distintos devuelve 409.',
      json(recurso.extend({ episodioId: dto.uuid, aviso: avisos }), { episodioId: ej.episodioId, ...ej.recurso, aviso }),
      { body: json(dto.seleccion, ej.seleccion), status: 201, errores: [404, 409],
        parametros: [parametro('Idempotency-Key', 'header', dto.uuid, ej.claveReenvio)] }) },
    '/ninos/{id}/crisis/{episodioId}/valoracion': { put: operacion('valorar',
      'Cerrar el episodio propio con SI, PARCIAL o NO. Repetir la respuesta es idempotente. Cambiarla devuelve 409.',
      json(z.strictObject({ episodio, aviso: avisos }), { episodio: ej.episodio, aviso }),
      { body: json(dto.valoracion, { efectividad: 'PARCIAL' }), errores: [404, 409], parametros: [id, episodioId] }) },
    '/ninos/{id}/crisis/{episodioId}/cierre': { put: operacion('cerrarCrisis',
      'El autor con INTERVENCION cierra una vez. Omitir efectividad o enviar null no suma ni resta. Cambiar el cierre devuelve 409.',
      json(z.strictObject({ episodio: episodio.extend({ cerradoEn: fecha.nullable() }), aviso: avisos }),
        { episodio: ej.sinValoracion, aviso }),
      { body: json(dto.cierre, { efectividad: null }), errores: [404, 409], parametros: [id, episodioId] }) },
    '/ninos/{id}/historial': { get: operacion('historial',
      'Titular, psicólogo o DECE/Inclusión con permiso HISTORIAL. Orden descendente. Por defecto limite=25 y desde=0.',
      json(historial, { episodios: [ej.episodio], limite: 25, desde: 0, aviso }),
      { parametros: [id, parametro('limite', 'query', dto.pagina.shape.limite.unwrap(), '25'),
        parametro('desde', 'query', dto.pagina.shape.desde.unwrap(), '0')] }) },
    '/ninos/{id}/catalogo': { get: operacion('catalogoPerfil',
      'Técnicas con INTERVENCION por media del perfil (SI +2, PARCIAL +1, NO −1). Sin respuestas, prioridad 0. En empate rige el orden base.',
      json(catalogo, { recursos: [ej.horizonte, ej.recurso], aviso }), { parametros: [id] }) },
    '/catalogo': { get: operacion('catalogo', 'Técnicas de calma en orden base, sin registro',
      json(catalogo, { recursos: [ej.recurso, ej.horizonte], aviso }), { publico: true }) },
    '/documentos': {
      get: operacion('listarDocumentos',
        'DECE_INCLUSION · Lista documentos institucionales y de estudiantes con HISTORIAL vigente para quien consulta. Con studentId sin autorización devuelve 403. Sin filtro omite los no autorizados.',
        json(z.strictObject({ documentos: z.array(documentoPrivado) }), { documentos: [ej.documentoPrivado] }),
        { parametros: [parametro('studentId', 'query', dto.consultaDocumentos.shape.studentId.unwrap(), ej.perfilId)] }),
      post: operacion('subirDocumento',
        'DECE_INCLUSION · Guarda en MinIO PDF, CSV o XLSX privados de hasta 5 MiB. Rechaza audio y video. Con studentId exige HISTORIAL vigente para quien carga, incluso al registrar. Sin autorización devuelve 403. Almacenamiento no disponible devuelve 503.',
        json(z.strictObject({ documento: documentoPrivado }), { documento: ej.documentoPrivado }),
        { body: json(dto.subirDocumento, ej.subirDocumento), status: 201, errores: [503] }),
    },
    '/documentos/{id}/contenido': {
      get: {
        operationId: 'descargarDocumento',
        summary: 'DECE_INCLUSION · Descarga privada sin URL pública. Devuelve 404 si el documento es ajeno, no existe o está asociado a un estudiante sin HISTORIAL vigente para quien descarga.',
        security: [{ bearer: [] }],
        parameters: [id],
        responses: {
          200: {
            description: 'Contenido binario del documento privado',
            content: {
              'application/pdf': { schema: { type: 'string', format: 'binary' } },
              'text/csv': { schema: { type: 'string', format: 'binary' } },
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
                schema: { type: 'string', format: 'binary' },
              },
            },
          },
          ...erroresDe(400, 401, 403, 404, 500, 503),
        },
      },
    },
    '/importaciones/estudiantes/vista-previa': {
      post: operacion('previsualizarImportacion',
        'DECE_INCLUSION · Valida un lote CSV o XLSX usando mapeador desacoplado e informa errores por fila sin escribir datos.',
        json(vistaPreviaImportacion, ej.vistaPreviaImportacion),
        { body: json(dto.importacionEstudiantes, ej.importacionCsv) }),
    },
    '/importaciones/estudiantes/confirmar': {
      post: operacion('confirmarImportacion',
        'DECE_INCLUSION · Confirma de forma atómica e idempotente un lote CSV o XLSX válido en la institución. Reintentar con la misma Idempotency-Key y archivo no duplica registros.',
        json(resultadoImportacion, ej.resultadoImportacion),
        {
          body: json(dto.importacionEstudiantes, ej.importacionCsv),
          status: 201,
          errores: [409, 422],
          parametros: [parametro('Idempotency-Key', 'header', dto.claveImportacion, ej.claveReenvio, true)],
        }),
    },
    '/auditoria': {
      get: operacion('listarAuditoria',
        'DECE_INCLUSION · Consulta registros mínimos de audit_logs de la institución (sin PII, audio, documentos ni notas clínicas).',
        json(z.strictObject({ registros: z.array(registroAuditoria), limite: z.int().min(1).max(100), desde: cantidad }),
          { registros: [ej.registroAuditoria], limite: 25, desde: 0 }),
        {
          parametros: [
            parametro('limite', 'query', dto.pagina.shape.limite.unwrap(), '25'),
            parametro('desde', 'query', dto.pagina.shape.desde.unwrap(), '0'),
            parametro('referencia', 'query', dto.uuid, ej.traceId),
          ],
        }),
    },
    '/ninos/{id}/supresion-arco': {
      post: operacion('suprimirPerfilArco',
        'Titular FAMILIA o REPRESENTANTE · Ejecuta supresión ARCO del perfil y sus referencias (PostgreSQL y objetos MinIO) y registra el resultado en audit_logs sin contenido sensible.',
        json(resultadoSupresionArco, ej.resultadoSupresionArco),
        { parametros: [id], body: json(dto.supresionArco, { confirmacion: 'SUPRIMIR' }) }),
    },
    '/videos/{clave}': { get: {
      operationId: 'videoLocal', summary: 'Reproducir video local', security: [],
      parameters: [parametro('clave', 'path', z.string(), 'circulo.mp4', true),
        parametro('Range', 'header', z.string(), 'bytes=0-23')],
      responses: { 200: mp4, 206: mp4, ...erroresDe(404, 416, 500) },
    } },
  },
};
