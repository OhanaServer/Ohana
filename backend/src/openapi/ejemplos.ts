import { aviso, avisoAnalisis, avisoAnalisisExterno } from '../services/perfiles.service';
import { prepararBorrador, prepararDiac } from '../services/borrador';

// Solo valores sintéticos y constantes. El documento se genera también sin base de datos.
export const perfilId = '00000000-0000-4000-8000-000000000001';
export const episodioId = '00000000-0000-4000-8000-000000000002';
export const adulto = { id: '00000000-0000-4000-8000-000000000003', rol: 'FAMILIA' };
export const claveReenvio = '00000000-0000-4000-8000-000000000004';
export const traceId = '00000000-0000-4000-8000-000000000005';
export const login = { correo: 'familia@example.test', clave: 'ejemplo-ficticio-123' };
export const sesion = { ...adulto, token: 'cabecera.ejemplo.firma', vence: '2026-01-10T18:00:00.000Z' };
export const datos = { alias: 'Sol', edad: 6 };
export const perfil = { ...datos, id: perfilId, familiaId: adulto.id };
export const curso = { id: '00000000-0000-4000-8000-000000000007', nombre: 'Inicial 2', age_segment: 'INFANTIL' };
export const docente = { id: '00000000-0000-4000-8000-000000000008', nombre: 'Docente Azul' };
export const estudiante = { id: perfilId, alias: datos.alias, cursoId: curso.id, cursoNombre: curso.nombre };
export const decision = { decision: 'ACEPTAR', version: aviso.version };
export const permiso = {
  perfilId, destinatarioId: '00000000-0000-4000-8000-000000000006',
  finalidad: 'HISTORIAL', ...decision,
};
export const constancia = { ...permiso, autorizanteId: adulto.id, momento: '2026-01-10T10:02:00.000Z' };
export const decisionAnalisis = {
  destinatarioId: permiso.destinatarioId, decision: 'ACEPTAR', version: avisoAnalisis.version,
};
export const constanciaAnalisis = {
  ...constancia, ...decisionAnalisis, finalidad: avisoAnalisis.finalidad, momento: '2026-01-10T10:04:00.000Z',
};
export const decisionAnalisisExterno = {
  destinatarioId: permiso.destinatarioId, decision: 'ACEPTAR', version: avisoAnalisisExterno.version,
};
export const constanciaAnalisisExterno = {
  ...constancia, ...decisionAnalisisExterno, finalidad: avisoAnalisisExterno.finalidad, momento: '2026-01-10T10:04:30.000Z',
};
export const borrador = prepararBorrador('AMBIENTE', 'AULA', { ajuste: 'ESPACIO_TRANQUILO' });
export const expedienteId = '00000000-0000-4000-8000-000000000009';
export const diac = { ...prepararDiac(2, borrador, false), expedienteId };
export const validacionDiac = { expedienteId, grado: 2, campos: diac.campos, aprobado: true };
export const diacValidado = {
  expedienteId, grado: 2, campos: diac.campos, estado: 'VALIDADO_DECE', version: 1,
  validadoEn: '2026-01-10T10:30:00.000Z',
};
export const observacion = {
  id: '00000000-0000-4000-8000-000000000010', ninoId: perfilId, autorId: docente.id,
  texto: 'Pidió una pausa y luego retomó la actividad.', fecha: '2026-01-10T10:20:00.000Z',
};
export const vozLibre = { student_id: perfilId, texto: observacion.texto, editable: true, registrado: false };
export const voz = {
  student_id: perfilId, abc: { antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' },
  requiereValidacionHumana: true, registrado: false,
};
export const seleccion = { perfilId, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' };
export const recurso = {
  tecnica: 'CIRCULO', video: '/api/v1/videos/circulo.mp4',
  guia: 'Ofrece mirar el círculo en silencio. Haz una pausa si lo prefiere.',
};
export const horizonte = {
  tecnica: 'HORIZONTE', video: '/api/v1/videos/horizonte.mp4',
  guia: 'Invita a observar el horizonte. Deja que elija si quiere continuar.',
};
export const episodio = {
  ...seleccion, id: episodioId, momento: '2026-01-10T10:05:00.000Z', tecnica: recurso.tecnica,
  video: recurso.video, efectividad: 'PARCIAL', valoradaEn: '2026-01-10T10:08:00.000Z',
};
export const sinValoracion = {
  ...episodio, efectividad: null, valoradaEn: null, cerradoEn: '2026-01-10T10:08:00.000Z',
};
export const documentoId = '00000000-0000-4000-8000-000000000009';
export const documentoPrivado = {
  id: documentoId,
  studentId: perfilId,
  contentType: 'application/pdf',
  sizeBytes: 12,
  sha256: 'a'.repeat(64),
  createdAt: '2026-01-10T11:00:00.000Z',
};
export const subirDocumento = {
  studentId: perfilId,
  contentType: 'application/pdf',
  contenidoBase64: 'JVBERi0xLjQK',
};
export const importacionCsv = {
  formato: 'CSV',
  contenidoBase64: Buffer.from('claveExterna,alias,edad,cursoNombre\nEST-001,Sol,5,Inicial 2\n', 'utf8').toString('base64'),
};
export const vistaPreviaImportacion = {
  totalFilas: 2,
  validas: 1,
  invalidas: 1,
  duplicadasEnArchivo: 0,
  yaRegistradas: 0,
  errores: [{
    fila: 3,
    campo: 'cursoNombre',
    codigo: 'CURSO_INVALIDO',
    mensaje: 'El curso o grado no existe en la institución.',
  }],
};
export const resultadoImportacion = {
  importId: '00000000-0000-4000-8000-000000000010',
  reintento: false,
  aceptados: 1,
  yaRegistrados: 0,
};
export const registroAuditoria = {
  id: '00000000-0000-4000-8000-000000000011',
  fecha: '2026-01-10T11:30:00.000Z',
  accion: 'ACCESO_HISTORIAL',
  resultado: 'PERMITIDO',
  referenciaAuditoria: traceId,
  actorId: adulto.id,
  rol: 'FAMILIA',
};
export const resultadoSupresionArco = {
  suprimido: true,
  referenciaAuditoria: traceId,
  eliminados: {
    diacValidaciones: 1,
    expedientesClinicos: 1,
    pautasAula: 1,
    observacionesAula: 1,
    episodiosAbc: 3,
    documentos: 1,
    importacionesMapa: 0,
    consentimientos: 4,
    perfiles: 1,
    objetosMinio: 1,
  },
};
