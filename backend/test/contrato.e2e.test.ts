import 'reflect-metadata';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import { connect } from 'node:net';
import { Pool } from 'pg';
import { JwtService } from '@nestjs/jwt';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { iniciar } from '../src/main';
import { migrar } from '../src/migrate';
import { CLAVE_SEMILLA_DEMO, sembrarDemo, SEMILLAS_DEMO } from '../src/seed';
import { IdentidadService } from '../src/services/identidad.service';
import { ErrorDominio } from '../src/entities/errores';
import { conContexto, Database } from '../src/repositories/database';
import { PgPerfiles } from '../src/repositories/perfiles.repository';
import {
  DOCUMENTOS_STORAGE, MOTOR_ANALISIS, VOZ_LOCAL,
  type AlmacenamientoDocumentoPort, type MotorAnalisisIAPort, type VozLocalPort,
} from '../src/ports/output';
import { vozSintetica } from './voz-sintetica';
import { MotorPedagogicoLocal } from '../src/repositories/motor-pedagogico.local';
import { ClienteContrato, compatible, comprobarDocumento } from './validar-contrato';
import { postgres } from './postgres';
import { claveDePrueba } from './entorno';

claveDePrueba();

const entorno = {
  DATABASE_URL: process.env.DATABASE_URL,
  OHANA_INSTITUTION_ID: process.env.OHANA_INSTITUTION_ID,
  MINIO_ENDPOINT: process.env.MINIO_ENDPOINT,
  MINIO_PORT: process.env.MINIO_PORT,
  MINIO_USE_SSL: process.env.MINIO_USE_SSL,
  MINIO_ACCESS_KEY: process.env.MINIO_ACCESS_KEY,
  MINIO_SECRET_KEY: process.env.MINIO_SECRET_KEY,
  MINIO_BUCKET: process.env.MINIO_BUCKET,
};
let db: Awaited<ReturnType<typeof postgres>>;
let app: Awaited<ReturnType<typeof iniciar>>;
let minioMock: ReturnType<typeof createServer>;
let api: ClienteContrato;
let familia: Cuenta;
let otra: Cuenta;
let representante: Cuenta;
let docente: Cuenta;
let dece: Cuenta;
let admin: Pool;
let perfilId: string;
const objetosMinio = new Map<string, { body: Buffer; contentType: string }>();
const fallarDeleteKeys = new Set<string>();
const bucketsMinio = new Set<string>();
const firmasMinio: string[] = [];
const cuenta = z.object({ id: z.uuidv4(), token: z.string() });
type Cuenta = z.infer<typeof cuenta>;
const historial = '/ninos/{id}/historial';
const analisis = '/ninos/{id}/analisis';
const permisoLocal = '/ninos/{id}/consentimiento-analisis';
const permisoExterno = '/ninos/{id}/consentimiento-analisis-externo';
const reporte = '/ninos/{id}/reporte-basico';
const valorar = '/ninos/{id}/crisis/{episodioId}/valoracion';
const cierre = '/ninos/{id}/crisis/{episodioId}/cierre';
const catalogo = '/ninos/{id}/catalogo';
const voz = '/ninos/{id}/voz';
const chat = '/ninos/{id}/chat';
const diac = '/ninos/{id}/diac';
const validarDiac = '/ninos/{id}/diac/validar';
const expedientes = '/ninos/{id}/expedientes';
const observaciones = '/ninos/{id}/observaciones';
const camposDiac = z.strictObject({
  objetivo: z.string(), estrategia: z.string(), evaluacion: z.string(), apoyo: z.string(),
});
const toques = '/ninos/{id}/crisis/tres-toques';
const observado = { antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' };
const abc = (perfilId: string) => ({ perfilId, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' });
const version = '1.1.0';
const datos = { alias: 'Sol', edad: 5 };
const aceptacion = { decision: 'ACEPTAR', version };
const error = z.strictObject({ code: z.string(), message: z.string(), traceId: z.uuidv4() });

async function registrar() {
  const login = { correo: randomUUID() + '@example.test', clave: randomUUID() };
  await api.enviar('POST', '/auth/registro', 201, { body: { ...login, rol: 'FAMILIA' } });
  return cuenta.parse(await api.enviar('POST', '/auth/login', 200, { body: login }));
}

async function aprovisionar(rol: 'REPRESENTANTE' | 'DOCENTE' | 'DECE_INCLUSION', cliente = api) {
  const login = { correo: randomUUID() + '@example.test', clave: randomUUID() };
  const alta = await cliente.enviar('POST', '/auth/registro', 201, { body: { ...login, rol: 'FAMILIA' } });
  const { id } = z.object({ id: z.uuid() }).parse(alta);
  await admin.query('UPDATE users SET role=$1 WHERE id=$2', [rol, id]);
  const resultado = await cliente.enviar('POST', '/auth/institucional', 200, { body: login });
  return cuenta.extend({ id: z.literal(id), rol: z.literal(rol) }).parse(resultado);
}

async function crearPerfil() {
  const alta = await api.enviar('POST', '/ninos', 201, {
    token: representante.token, body: { ...datos, consentimiento: aceptacion },
  });
  return z.object({ perfil: z.object({ id: z.uuidv4() }) }).parse(alta).perfil.id;
}

const pautas = '/ninos/{id}/pautas';
function decidir(id: string, destinatario: Cuenta, finalidad: 'INTERVENCION' | 'HISTORIAL',
  decision: 'ACEPTAR' | 'RECHAZAR' | 'RETIRAR', actor = representante, estado = 201) {
  return api.enviar('POST', '/consentimientos', estado, {
    token: actor.token, body: { perfilId: id, destinatarioId: destinatario.id, finalidad, decision, version },
  });
}

function consentir(id: string, decision = 'ACEPTAR', estado = 201, destinatario = dece) {
  return api.enviar('POST', permisoLocal, estado, {
    path: { id }, token: representante.token, body: { destinatarioId: destinatario.id, version: '1.0.0', decision },
  });
}

function consentirExterno(id: string, decision = 'ACEPTAR', estado = 201, destinatario = dece, cliente = api) {
  return cliente.enviar('POST', permisoExterno, estado, {
    path: { id }, token: representante.token, body: { destinatarioId: destinatario.id, version: '1.0.0', decision },
  });
}

function analizar(id: string, estado = 200, body: unknown = { ambito: 'AULA' }, actor = dece) {
  return api.enviar('POST', analisis, estado, { path: { id }, token: actor.token, body });
}

function registrarAbc(id: string) {
  return api.enviar('POST', '/crisis', 201, {
    token: representante.token,
    body: { perfilId: id, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' },
  });
}

async function contextoAutorizado() {
  const id = await crearPerfil();
  await decidir(id, dece, 'HISTORIAL', 'ACEPTAR');
  await consentir(id);
  for (let i = 0; i < 3; i++) await registrarAbc(id);
  return id;
}

async function expediente(id: string) {
  const { rows } = await admin.query<{ id: string }>(`INSERT INTO clinical_records (institution_id,student_id,notes)
    SELECT institution_id,id,'Contenido reservado sintético' FROM students WHERE id=$1 RETURNING id`, [id]);
  return rows[0]!.id;
}

before(async () => {
  minioMock = createServer((req, res) => {
    const auth = req.headers.authorization ?? '';
    if (auth) firmasMinio.push(auth);
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const partes = url.pathname.split('/').filter(Boolean);
    const bucket = partes[0] ?? '';
    const key = partes.slice(1).join('/');
    if (!auth.startsWith('AWS4-HMAC-SHA256 ')) {
      res.statusCode = 403;
      return res.end();
    }
    if (!key) {
      if (req.method === 'HEAD') {
        res.statusCode = bucketsMinio.has(bucket) ? 200 : 404;
        return res.end();
      }
      if (req.method === 'PUT') {
        bucketsMinio.add(bucket);
        res.statusCode = 200;
        return res.end();
      }
      res.statusCode = 405;
      return res.end();
    }
    const rutaObj = `${bucket}/${key}`;
    if (req.method === 'PUT') {
      const trozos: Buffer[] = [];
      req.on('data', (c: Buffer) => trozos.push(c));
      req.on('end', () => {
        objetosMinio.set(rutaObj, {
          body: Buffer.concat(trozos),
          contentType: req.headers['content-type'] ?? 'application/octet-stream',
        });
        res.statusCode = 200;
        res.end();
      });
      return;
    }
    if (req.method === 'GET') {
      const obj = objetosMinio.get(rutaObj);
      if (!obj) {
        res.statusCode = 404;
        return res.end();
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', obj.contentType);
      return res.end(obj.body);
    }
    if (req.method === 'DELETE') {
      if (fallarDeleteKeys.has(rutaObj)) {
        res.statusCode = 500;
        return res.end();
      }
      objetosMinio.delete(rutaObj);
      res.statusCode = 204;
      return res.end();
    }
    res.statusCode = 405;
    res.end();
  });
  minioMock.listen(0, '127.0.0.1');
  await once(minioMock, 'listening');
  const addr = minioMock.address();
  if (!addr || typeof addr === 'string') throw new Error('Mock MinIO sin puerto');

  db = await postgres();
  await migrar(db.url, db.rol);
  admin = new Pool({ connectionString: db.url });
  process.env.DATABASE_URL = db.appUrl;
  process.env.OHANA_INSTITUTION_ID = '00000000-0000-4000-8000-000000000001';
  process.env.MINIO_ENDPOINT = '127.0.0.1';
  process.env.MINIO_PORT = String(addr.port);
  process.env.MINIO_USE_SSL = 'false';
  process.env.MINIO_ACCESS_KEY = 'ohana_ci_minio';
  process.env.MINIO_SECRET_KEY = 'ohana_ci_minio_secret';
  process.env.MINIO_BUCKET = 'ohana-private-docs';
  app = await iniciar(0);
  api = new ClienteContrato(await app.getUrl(), await comprobarDocumento(app));
  familia = await registrar();
  otra = await registrar();
  representante = await aprovisionar('REPRESENTANTE');
  docente = await aprovisionar('DOCENTE');
  dece = await aprovisionar('DECE_INCLUSION');
  await admin.query(`INSERT INTO teacher_assignments (institution_id,teacher_id,course_id,subject)
    SELECT institution_id,$1,id,'Arte' FROM courses WHERE intake`, [docente.id]);
  const alta = await api.enviar('POST', '/ninos', 201,
    { token: familia.token, body: { ...datos, consentimiento: aceptacion } });
  perfilId = z.object({ perfil: z.object({ id: z.uuidv4() }) }).parse(alta).perfil.id;
});

after(async () => {
  try { await app?.close(); }
  finally {
    if (minioMock?.listening) {
      minioMock.close();
      await once(minioMock, 'close');
    }
    for (const [clave, valor] of Object.entries(entorno)) {
      if (valor === undefined) delete process.env[clave];
      else process.env[clave] = valor;
    }
    await admin?.end();
    await db?.stop();
  }
});

void test('OH-11 G1 | OpenAPI 3.1 versionado, rutas Nest, ejemplos y respuestas HTTP reales', async t => {
  const token = familia.token;
  const path = { id: perfilId };
  const query = { perfilId };
  await api.enviar('GET', '/avisos', 200);
  await api.enviar('GET', '/catalogo', 200);
  await api.enviar('GET', '/ninos', 200, { token });
  await api.enviar('GET', '/ninos/{id}', 200, { token, path });
  await api.enviar('PUT', '/ninos/{id}', 200, { token, path, body: { ...datos, edad: 6 } });
  await api.enviar('POST', '/consentimientos', 201, {
    token, body: { ...aceptacion, perfilId, destinatarioId: familia.id, finalidad: 'REGISTRO_ABC' },
  });
  await api.enviar('GET', '/consentimientos', 200, { token, query });
  assert.deepEqual(await api.enviar('GET', '/autorizaciones', 200, { token, query }),
    { intervencion: true, historial: true });
  const body = abc(perfilId);
  const headers = { 'Idempotency-Key': randomUUID() };
  const alta = await api.enviar('POST', '/crisis', 201, { token, body, headers });
  const { episodioId } = z.object({ episodioId: z.uuidv4() }).parse(alta);
  await api.enviar('POST', '/crisis', 409, { token, body: { ...body, antecedente: 'ESPERA' }, headers });
  await api.enviar('GET', historial, 200, { token, path });
  await api.enviar('PUT', valorar, 200, { token, path: { ...path, episodioId }, body: { efectividad: 'SI' } });
  await api.enviar('PUT', cierre, 200, { token, path: { ...path, episodioId }, body: { efectividad: 'SI' } });
  await api.enviar('GET', historial, 200, { token, path, query: { limite: '10', desde: '0' } });
  await api.enviar('GET', catalogo, 200, { token, path });
  const video = { clave: 'circulo.mp4' };
  await api.enviar('GET', '/videos/{clave}', 200, { path: video });
  assert.equal(await api.enviar('GET', '/videos/{clave}', 206,
    { path: video, headers: { Range: 'bytes=0-23' } }), 24);
  await api.enviar('GET', '/videos/{clave}', 416, { path: video, headers: { Range: 'bytes=40-20' } });
  const temporal = await registrar();
  await api.enviar('POST', '/auth/logout', 204, { token: temporal.token });
  const id = await crearPerfil();
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  await api.enviar('GET', pautas, 200, { path: { id }, token: docente.token });
  for (const ruta of ['/cursos', '/docentes', '/estudiantes']) {
    await api.enviar('GET', ruta, 200, { token: dece.token });
  }
  await api.enviar('GET', '/docentes/me/estudiantes', 200, { token: docente.token });
  const autorizado = await contextoAutorizado();
  await api.enviar('GET', permisoLocal, 200, { path: { id: autorizado }, token: representante.token });
  await consentirExterno(autorizado, 'RECHAZAR');
  await api.enviar('GET', permisoExterno, 200, { path: { id: autorizado }, token: representante.token });
  await analizar(autorizado);
  await api.enviar('GET', reporte, 200, { path: { id: autorizado }, token: dece.token });
  const pdfEjemplo = Buffer.from('%PDF-1.4\n%contrato\n%%EOF\n', 'ascii');
  const subidaDoc = await api.enviar('POST', '/documentos', 201, {
    token: dece.token,
    body: { studentId: autorizado, contentType: 'application/pdf', contenidoBase64: pdfEjemplo.toString('base64') },
  });
  const docId = z.object({ documento: z.object({ id: z.uuidv4() }) }).parse(subidaDoc).documento.id;
  await api.enviar('GET', '/documentos', 200, { token: dece.token, query: { studentId: autorizado } });
  const descargado = await api.enviar('GET', '/documentos/{id}/contenido', 200,
    { token: dece.token, path: { id: docId } });
  assert.ok(Buffer.isBuffer(descargado) && descargado.equals(pdfEjemplo));
  const csvContrato = Buffer.from('claveExterna,alias,edad,cursoNombre\nG1-EST-1,Brisa,5,Ingreso v1\n', 'utf8');
  await api.enviar('POST', '/importaciones/estudiantes/vista-previa', 200, {
    token: dece.token,
    body: { formato: 'CSV', contenidoBase64: csvContrato.toString('base64') },
  });
  await api.enviar('POST', '/importaciones/estudiantes/confirmar', 201, {
    token: dece.token,
    headers: { 'Idempotency-Key': randomUUID() },
    body: { formato: 'CSV', contenidoBase64: csvContrato.toString('base64') },
  });
  const aula = { token: docente.token, path: { id } };
  const reconocer = t.mock.method(app.get<VozLocalPort>(VOZ_LOCAL), 'reconocer', () => Promise.resolve(observado));
  await api.enviar('POST', voz, 200, { ...aula, pcm: Buffer.alloc(3200, 12) });
  const texto = 'Pidió una pausa durante la actividad.';
  reconocer.mock.mockImplementation(() => Promise.resolve({ texto }));
  await api.enviar('POST', voz, 200, { ...aula, pcm: Buffer.alloc(3200, 12), query: { modo: 'libre' } });
  await api.enviar('POST', observaciones, 201, { ...aula, body: { texto } });
  await api.enviar('GET', observaciones, 200, { ...aula, query: { limite: '5', desde: '0' } });
  await api.enviar('POST', chat, 200, { ...aula, body: { consulta: '¿Cómo anticipar el cambio?' } });
  await api.enviar('PUT', toques, 200, { ...aula, headers, body: observado });
  const inclusion = { token: dece.token, path: { id: autorizado } };
  const ficha = { grado: 2, expedienteId: await expediente(autorizado) };
  await api.enviar('GET', expedientes, 200, inclusion);
  const { campos } = z.object({ campos: camposDiac }).parse(await api.enviar('POST', diac, 200,
    { ...inclusion, body: ficha }));
  await api.enviar('POST', validarDiac, 201, { ...inclusion, body: { ...ficha, campos, aprobado: true } });
  await api.enviar('GET', '/auditoria', 200, { token: dece.token, query: { limite: '10', desde: '0' } });
  const temporalArco = await crearPerfil();
  await api.enviar('POST', '/ninos/{id}/supresion-arco', 200, {
    token: representante.token, path: { id: temporalArco }, body: { confirmacion: 'SUPRIMIR' },
  });
  api.verificarCobertura();
});

void test('OH-11 G1 | el control rechaza cambios de ruta, campo, autorización o estado', () => {
  const modificado = () => structuredClone(api.spec);
  const sinRuta = modificado();
  delete sinRuta.paths['/crisis'];
  assert.throws(() => compatible(api.spec, sinRuta), /Operación eliminada/);
  const sinCampo = modificado();
  sinCampo.paths['/crisis']!.post!.requestBody!.content['application/json']!.schema.required = ['perfilId'];
  assert.throws(() => compatible(api.spec, sinCampo), /Contrato v1 alterado/);
  const sinProteccion = modificado();
  sinProteccion.paths[historial]!.get!.security = [];
  assert.throws(() => compatible(api.spec, sinProteccion), /Contrato v1 alterado/);
  const sinRespuesta = modificado();
  delete sinRespuesta.paths[historial]!.get!.responses['403'];
  assert.throws(() => compatible(api.spec, sinRespuesta), /Contrato v1 alterado/);
});

void test('OH-31 CA-01 | el congelamiento cubre seis flujos, errores, parámetros y operaciones nuevas', () => {
  for (const [ruta, verbo] of [
    ['/crisis', 'post'], [historial, 'get'], ['/consentimientos', 'post'],
    ['/importaciones/estudiantes/vista-previa', 'post'], ['/importaciones/estudiantes/confirmar', 'post'],
    [chat, 'post'], [diac, 'post'], [validarDiac, 'post'],
  ] as const) {
    const copia = structuredClone(api.spec);
    const op = copia.paths[ruta]![verbo]!;
    delete op.responses['403'];
    assert.throws(() => compatible(api.spec, copia), /Contrato v1 alterado/);
  }
  const alterado = structuredClone(api.spec);
  alterado.paths['/importaciones/estudiantes/confirmar']!.post!.parameters = [];
  assert.throws(() => compatible(api.spec, alterado), /Contrato v1 alterado/);
  const ampliado = structuredClone(api.spec);
  ampliado.paths['/futura'] = ampliado.paths['/crisis']!;
  compatible(api.spec, ampliado);
  const sinPrefijo = structuredClone(api.spec);
  sinPrefijo.servers = [{ url: '/api/v2' as '/api/v1' }];
  assert.throws(() => compatible(api.spec, sinPrefijo), /Prefijo del contrato v1 alterado/);
  // Alterar el esquema de error uniforme { code, message, traceId } en Error403 rompe compatibilidad.
  const errorAlterado = structuredClone(api.spec);
  const resp403 = errorAlterado.paths[historial]!.get!.responses['403']!;
  const schema403 = resp403.content!['application/json']!.schema as { required?: string[] };
  schema403.required = ['code'];
  assert.throws(() => compatible(api.spec, errorAlterado), /Contrato v1 alterado/);
});

void test('OH-11 G2 | 400 y 404 uniformes sin reflejar parámetros, cuerpo o identificadores', async t => {
  const registro = t.mock.method(console, 'error', () => undefined);
  const token = familia.token;
  const path = { id: perfilId };
  const respuestas = [
    await api.enviar('GET', historial, 400, { token, path, query: { limite: '0' } }),
    await api.enviar('GET', historial, 400, { token, path: { id: 'dato-privado' } }),
    await api.enviar('POST', '/crisis', 400, { token, raw: '{"alias":"privado"' }),
    await api.enviar('POST', '/crisis', 400, { token, body: { perfilId, alias: 'privado' } }),
    await api.enviar('PUT', valorar, 404, { token, path: { ...path, episodioId: randomUUID() },
      body: { efectividad: 'NO' } }),
  ].map(r => error.parse(r));
  assert.equal(new Set(respuestas.map(r => r.traceId)).size, respuestas.length);
  assert.equal(respuestas[0]!.code, 'ENTRADA_INVALIDA');
  assert.equal(respuestas.at(-1)!.code, 'NO_ENCONTRADO');
  await api.enviar('POST', '/crisis', 413, { token, body: { dato: 'x'.repeat(120000) } });
  const desconocida = await fetch(await app.getUrl() + '/api/v1/privado-' + perfilId);
  assert.equal(desconocida.status, 404);
  assert.equal(error.parse(await desconocida.json()).message, 'Recurso no disponible.');
  assert.equal(registro.mock.callCount(), 0);
});

void test('OH-11 G3 | 401 y 403 indistinguibles por existencia de perfil y sin datos privados', async t => {
  const registro = t.mock.method(console, 'error', () => undefined);
  for (const id of [perfilId, randomUUID()]) {
    for (const token of [undefined, 'x'.repeat(43)]) {
      const r = error.parse(await api.enviar('GET', historial, 401, { token, path: { id } }));
      assert.equal(r.code, 'NO_AUTENTICADO');
    }
    const denegado = error.parse(await api.enviar('GET', historial, 403, { token: otra.token, path: { id } }));
    assert.equal(denegado.code, 'ACCESO_DENEGADO');
    assert.equal(denegado.message, 'No tienes permiso para esta operación.');
    for (const ruta of ['/autorizaciones', '/consentimientos']) {
      await api.enviar('GET', ruta, 401, { query: { perfilId: id } });
      await api.enviar('GET', ruta, 403, { token: otra.token, query: { perfilId: id } });
    }
  }
  assert.equal(registro.mock.callCount(), 0);
});

void test('OH-11 | un error real de PostgreSQL se reduce al contrato público 500', async t => {
  const registro = t.mock.method(console, 'error', () => undefined);
  const pool = app.get(Database).pool;
  t.mock.method(app.get(IdentidadService), 'autenticar', () =>
    pool.query('SELECT * FROM tabla_sintetica_inexistente_oh11'));
  const respuesta = error.parse(await api.enviar('GET', historial, 500,
    { path: { id: perfilId }, token: familia.token }));
  assert.equal(respuesta.message, 'No se pudo completar la solicitud.');
  assert.equal(respuesta.code, 'ERROR_INTERNO');
  assert.deepEqual(registro.mock.calls.map(c => c.arguments), [
    [{ code: respuesta.code, traceId: respuesta.traceId, exceptionName: 'DatabaseError' }],
  ]);
});

void test('OH-11 | el log 500 usa una categoría fija aunque la excepción contenga datos privados', async t => {
  const registro = t.mock.method(console, 'error', () => undefined);
  const fallo = Object.assign(new Error('mensaje privado'), { name: perfilId, code: 'privado', payload: datos });
  t.mock.method(app.get(IdentidadService), 'autenticar', () => { throw fallo; });
  const respuesta = error.parse(await api.enviar('GET', historial, 500,
    { path: { id: perfilId }, token: familia.token }));
  assert.deepEqual(registro.mock.calls.map(c => c.arguments), [
    [{ code: 'ERROR_INTERNO', traceId: respuesta.traceId, exceptionName: 'Error' }],
  ]);
});

void test('OH-12 G1 | JWT ausente, alterado, revocado o con rol obsoleto devuelve 401 sin datos', async () => {
  const id = await crearPerfil();
  const path = { id };
  const jwt = app.get(JwtService);
  const claims = jwt.verify<Record<string, unknown>>(representante.token);
  assert.equal(claims.userId, representante.id);
  assert.equal(claims.institutionId, app.get(Database).institucion);
  assert.equal(claims.role, 'REPRESENTANTE');
  const temporal = await registrar();
  await api.enviar('POST', '/auth/logout', 204, { token: temporal.token });
  const antiguo = await registrar();
  await admin.query("UPDATE users SET role='REPRESENTANTE' WHERE id=$1", [antiguo.id]);
  for (const token of [undefined, 'token-invalido', representante.token + 'x', temporal.token, antiguo.token,
    jwt.sign({ ...claims, exp: 1 }), jwt.sign({ ...claims, institutionId: randomUUID() }),
    jwt.sign({ ...claims, role: 'DECE_INCLUSION' }), jwt.sign({ ...claims, jti: randomUUID() })]) {
    const denegado = error.parse(await api.enviar('GET', historial, 401, { path, token }));
    assert.equal(denegado.code, 'NO_AUTENTICADO');
  }
  for (const destino of [id, randomUUID()]) {
    const denegado = error.parse(await api.enviar('GET', '/ninos/{id}', 403,
      { path: { id: destino }, token: otra.token }));
    assert.equal(denegado.code, 'ACCESO_DENEGADO');
  }
});

void test('OH-12 G2 | representante vinculado, docente asignado por materia y DECE con delegación', async () => {
  const id = await crearPerfil();
  const path = { id };
  const leer = (ruta: string, actor: Cuenta, estado: number) =>
    api.enviar('GET', ruta, estado, { path, token: actor.token });
  await admin.query(`INSERT INTO classroom_guidelines (institution_id, student_id, subject, guidance, authorized)
    SELECT s.institution_id,s.id,g.* FROM students s CROSS JOIN (VALUES
      ('Arte','Permitida',true),('Arte','Sin publicar',false),('Lengua','Otra materia',true)
    ) g(materia,pauta,autorizada) WHERE s.id=$1`, [id]);
  await admin.query(`INSERT INTO clinical_records (institution_id,student_id,notes)
    SELECT institution_id,id,'Nota privada sintética' FROM students WHERE id=$1`, [id]);
  await leer('/ninos/{id}', representante, 200);
  await api.enviar('GET', '/ninos/{id}', 403, { path: { id: perfilId }, token: representante.token });
  await leer(pautas, docente, 403);
  await leer(historial, dece, 403);
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  assert.deepEqual(await leer(pautas, docente, 200), { pautas: [{ materia: 'Arte', pauta: 'Permitida' }] });
  await leer(historial, docente, 403);
  await leer('/ninos/{id}', docente, 403);
  await leer(pautas, representante, 403);
  await leer(pautas, dece, 403);
  await decidir(id, docente, 'HISTORIAL', 'ACEPTAR', representante, 400);
  await decidir(id, dece, 'INTERVENCION', 'ACEPTAR', representante, 400);
  await decidir(id, dece, 'HISTORIAL', 'ACEPTAR');
  await leer(historial, dece, 200);
  await api.enviar('GET', historial, 403, { path: { id: perfilId }, token: dece.token });
  await leer('/ninos/{id}', dece, 403);
  await api.enviar('GET', '/consentimientos', 403, { query: { perfilId: id }, token: dece.token });
  await decidir(id, dece, 'HISTORIAL', 'RETIRAR');
  await leer(historial, dece, 403);
  const sinCurso = await aprovisionar('DOCENTE');
  await decidir(id, sinCurso, 'INTERVENCION', 'ACEPTAR');
  await leer(pautas, sinCurso, 403);
  await admin.query(`WITH nuevo AS (
      INSERT INTO courses (institution_id,name,age_segment)
      SELECT institution_id,'Otro curso','INFANTIL' FROM students WHERE id=$1 RETURNING id
    ) UPDATE students SET course_id=(SELECT id FROM nuevo) WHERE id=$1`, [id]);
  await leer(pautas, docente, 403);
});

void test('OH-12 G2 | dos instancias con la misma clave aíslan los tres roles por institución', async () => {
  const segunda = randomUUID();
  await admin.query("INSERT INTO institutions (id,name) VALUES ($1,'Segunda')", [segunda]);
  await admin.query(`INSERT INTO courses (institution_id,name,age_segment,intake)
    VALUES ($1,'Inicial','INFANTIL',true)`, [segunda]);
  process.env.OHANA_INSTITUTION_ID = segunda;
  let externa: typeof app | undefined;
  try {
    externa = await iniciar(0);
    const destino = new ClienteContrato(await externa.getUrl(), api.spec);
    const login = { correo: randomUUID() + '@example.test', clave: randomUUID() };
    await destino.enviar('POST', '/auth/registro', 201, { body: { ...login, rol: 'FAMILIA' } });
    const titular = cuenta.parse(await destino.enviar('POST', '/auth/login', 200, { body: login }));
    const alta = await destino.enviar('POST', '/ninos', 201,
      { token: titular.token, body: { ...datos, consentimiento: aceptacion } });
    const path = z.object({ perfil: z.object({ id: z.uuid() }) }).parse(alta).perfil;
    for (const [ruta, actor, body] of [[chat, docente, { consulta: 'ruido' }],
      [diac, dece, { grado: 2, expedienteId: randomUUID() }]] as const) {
      await destino.enviar('POST', ruta, 401, { path, token: actor.token, body });
      await api.enviar('POST', ruta, 403, { path, token: actor.token, body });
    }
    await destino.enviar('POST', analisis, 401, { path, token: dece.token, body: { ambito: 'GENERAL' } });
    await analizar(path.id, 403);
    await api.enviar('GET', reporte, 403, { path, token: dece.token });
    await consentir(path.id, 'ACEPTAR', 403);
    await consentirExterno(path.id, 'ACEPTAR', 403);
    const inicio = await destino.enviar('POST', '/crisis', 201, { token: titular.token, body: abc(path.id) });
    const { episodioId } = z.object({ episodioId: z.uuidv4() }).parse(inicio);
    for (const [cliente, estado] of [[destino, 401], [api, 403]] as const) {
      const token = familia.token;
      await cliente.enviar('GET', catalogo, estado, { token, path });
      for (const ruta of [valorar, cierre]) {
        await cliente.enviar('PUT', ruta, estado, {
          token, path: { ...path, episodioId }, body: { efectividad: 'NO' },
        });
      }
    }
    await destino.enviar('PUT', cierre, 200, {
      token: titular.token, path: { ...path, episodioId }, body: { efectividad: 'SI' },
    });
    for (const [actor, ruta] of [[representante, '/ninos/{id}'], [docente, pautas], [dece, historial]] as const) {
      await destino.enviar('GET', ruta, 401, { path, token: actor.token });
      await api.enviar('GET', ruta, 403, { path, token: actor.token });
    }
    await destino.enviar('POST', '/consentimientos', 400, { token: titular.token, body: {
      perfilId: path.id, destinatarioId: dece.id, finalidad: 'HISTORIAL', ...aceptacion,
    } });
  } finally {
    process.env.OHANA_INSTITUTION_ID = app.get(Database).institucion;
    await externa?.close();
  }
});

void test('OH-12 G3 | decisiones versionadas, retiro inmediato con el mismo JWT y ayuda pública', async () => {
  const id = await crearPerfil();
  const path = { id };
  const token = docente.token;
  const consultar = () => api.enviar('GET', '/consentimientos', 200,
    { query: { perfilId: id }, token: representante.token });
  const aviso = z.object({ version: z.literal(version), alcance: z.string().regex(/educativa/) });
  aviso.parse(await api.enviar('GET', '/avisos', 200));
  const constancias = z.object({ decisiones: z.array(z.object({
    version: z.literal(version), finalidad: z.string(), decision: z.string(), momento: z.iso.datetime(),
    perfilId: z.literal(id), autorizanteId: z.literal(representante.id), destinatarioId: z.uuid(),
  })) });
  assert.equal(constancias.parse(await consultar()).decisiones.length, 1);
  await api.enviar('GET', pautas, 403, { token, path });
  await api.enviar('POST', '/consentimientos', 409, { token: representante.token, body: {
    perfilId: id, destinatarioId: docente.id, decision: 'ACEPTAR', version: '1.0.0', finalidad: 'INTERVENCION',
  } });
  for (const decision of ['ACEPTAR', 'RECHAZAR', 'ACEPTAR', 'RETIRAR'] as const) {
    await decidir(id, docente, 'INTERVENCION', decision);
    await api.enviar('GET', pautas, decision === 'ACEPTAR' ? 200 : 403, { token, path });
  }
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR', otra, 403);
  await api.enviar('GET', pautas, 403, { token, path });
  await api.enviar('POST', '/crisis', 403, { token, body: {
    perfilId: id, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA',
  } });
  const guardadas = constancias.parse(await consultar()).decisiones.filter(d => d.destinatarioId === docente.id);
  assert.ok(guardadas.every(d => d.finalidad === 'INTERVENCION'));
  assert.deepEqual(guardadas.map(d => d.decision), ['RETIRAR', 'ACEPTAR', 'RECHAZAR', 'ACEPTAR']);
  await api.enviar('GET', '/avisos', 200);
  await api.enviar('GET', '/catalogo', 200);
  await api.enviar('GET', '/videos/{clave}', 200, { path: { clave: 'circulo.mp4' } });
});

void test('OH-35 G1 y G3 | solo se procesa una categoría y el borrador local necesita validación humana', async t => {
  const id = await contextoAutorizado();
  const motor = t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar');
  const respuesta = await analizar(id);
  assert.equal(motor.mock.callCount(), 1);
  const [categoria, cancelacion] = motor.mock.calls[0]!.arguments;
  assert.equal(categoria, 'AMBIENTE');
  assert.ok(cancelacion instanceof AbortSignal);
  const datos = z.object({
    estado: z.literal('PENDIENTE_VALIDACION_HUMANA'),
    requiereValidacionHumana: z.literal(true), exportable: z.literal(false),
    observaciones: z.array(z.string()).min(1), limites: z.array(z.string()).min(1),
    referencias: z.array(z.object({ tema: z.string(), url: z.string().startsWith('https://educacion.gob.ec/') })),
  }).parse(respuesta);
  assert.deepEqual(datos.referencias.map(r => r.tema), ['LOEI', 'DIAC', 'NEE', 'SALUD_MENTAL']);
  for (const dato of [id, dece.id, representante.id, 'Sol', 'LLANTO', 'PAUSA']) {
    assert.ok(!JSON.stringify(respuesta).includes(dato));
  }
  const decisiones = await api.enviar('GET', '/consentimientos', 200, { token: representante.token, query: { perfilId: id } });
  assert.ok(!JSON.stringify(decisiones).includes('ANALISIS_LOCAL'));
  motor.mock.mockImplementation(() => Promise.resolve({ ajuste: 'ESPACIO_TRANQUILO', diagnostico: 'privado' }));
  await analizar(id, 502);
  motor.mock.mockImplementation(() => Promise.resolve({ ajuste: 'prescripción' }));
  await analizar(id, 502);
});

void test('OH-35 G2 | denegación, retiro y riesgo impiden invocar al motor. Auditoría sin contenido', async t => {
  const id = await crearPerfil();
  const path = { id };
  const token = dece.token;
  const motor = t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar');
  const auditoria = t.mock.method(console, 'info', () => undefined);
  await api.enviar('POST', analisis, 401, { path, body: { ambito: 'AULA' } });
  await consentir(id, 'ACEPTAR', 403);
  await decidir(id, dece, 'HISTORIAL', 'ACEPTAR');
  await analizar(id, 403);
  await consentir(id, 'RECHAZAR');
  await analizar(id, 403);
  await consentir(id);
  await analizar(id, 422);
  for (let i = 0; i < 3; i++) await registrarAbc(id);
  const extras = [
    { nombre: 'Sol' }, { cedula: '0000000000' }, { correo: 'sintetico@example.test' }, { telefono: '0000000000' },
    { direccion: 'Calle de prueba' }, { audio: [1, 2] }, { video: 'clip.mp4' }, { imagen: 'foto' },
    { documento: { contenido: 'original' } }, { ambito: 'Nombre privado' }, { requiereValidacionHumana: false },
  ];
  for (const extra of extras) await analizar(id, 400, { ambito: 'AULA', ...extra });
  await api.enviar('POST', analisis, 400, { token, path, body: { ambito: 'AULA' }, query: { alias: 'Sol' } });
  await api.enviar('POST', analisis, 400, { token, path, raw: '{"dato":"privado"' });
  await api.enviar('POST', analisis, 413, { token, path, body: { archivo: 'x'.repeat(120000) } });
  // Simular datos históricos que no pasaron por el DTO actual.
  await admin.query("UPDATE registros_crisis_abc SET antecedente='Sol' WHERE perfil_id=$1", [id]);
  await analizar(id, 422);
  for (const cuenta of [docente, otra, representante]) await analizar(id, 403, { ambito: 'GENERAL' }, cuenta);
  await consentir(id, 'RETIRAR');
  await analizar(id, 403);
  await consentir(id);
  await decidir(id, dece, 'HISTORIAL', 'RETIRAR');
  await analizar(id, 403);
  await decidir(id, dece, 'HISTORIAL', 'ACEPTAR');
  await analizar(id, 403);
  assert.equal(motor.mock.callCount(), 0);
  const eventos = auditoria.mock.calls.map(c => c.arguments);
  const esquema = z.tuple([z.strictObject({
    evento: z.literal('ANALISIS_LOCAL'), resultado: z.enum(['NO_AUTENTICADO', 'ACCESO_DENEGADO',
      'CONTEXTO_NO_APTO', 'ENTRADA_INVALIDA', 'CUERPO_EXCESIVO']),
  })]);
  assert.deepEqual(eventos.map(evento => esquema.parse(evento)[0].resultado), [
    'NO_AUTENTICADO', 'ACCESO_DENEGADO', 'ACCESO_DENEGADO', 'CONTEXTO_NO_APTO',
    ...extras.map(() => 'ENTRADA_INVALIDA'), 'ENTRADA_INVALIDA', 'ENTRADA_INVALIDA', 'CUERPO_EXCESIVO',
    'CONTEXTO_NO_APTO', ...Array.from({ length: 6 }, () => 'ACCESO_DENEGADO'),
  ]);
});

function diferida<T>() {
  let resolve!: (valor: T) => void;
  const promise = new Promise<T>(resolver => { resolve = resolver; });
  return { promise, resolve };
}

function cargaDocumento(studentId: string, actor = dece) {
  const contenidoBase64 = Buffer.from('campo,valor\nuno,dos\n').toString('base64');
  return { token: actor.token, body: { studentId, contentType: 'text/csv', contenidoBase64 } };
}

function denegacionDocumento(respuesta: unknown) {
  const cuerpo = error.parse(respuesta);
  assert.equal(cuerpo.code, 'ACCESO_DENEGADO');
  assert.equal(cuerpo.message, 'No tienes permiso para esta operación.');
}

async function comprobarSinAlta(studentId: string, previos: string[]) {
  // Consultar como migrador para distinguir un rollback de una fila oculta por RLS.
  const resultado = await admin.query('SELECT id FROM private_documents WHERE student_id=$1', [studentId]);
  assert.equal(resultado.rowCount, 0);
  assert.equal((await admin.query('SELECT 1 FROM pending_document_uploads')).rowCount, 0);
  assert.deepEqual([...objetosMinio.keys()], previos);
}

void test('OH-77 CA-01 | solo HISTORIAL del DECE actual permite llegar a MinIO', async () => {
  const studentId = await crearPerfil();
  const previos = [...objetosMinio.keys()];
  const firmas = firmasMinio.length;
  const rechazar = async (id: string, actor = dece) => {
    denegacionDocumento(await api.enviar('POST', '/documentos', 403, cargaDocumento(id, actor)));
  };
  await rechazar(studentId);
  await rechazar(randomUUID());
  await decidir(studentId, dece, 'HISTORIAL', 'RECHAZAR');
  await rechazar(studentId);
  await decidir(studentId, dece, 'HISTORIAL', 'ACEPTAR');
  await rechazar(studentId, await aprovisionar('DECE_INCLUSION'));
  await rechazar(studentId, docente);
  await decidir(studentId, dece, 'HISTORIAL', 'RETIRAR');
  await rechazar(studentId);
  assert.equal(firmasMinio.length, firmas);
  await comprobarSinAlta(studentId, previos);
});

void test('OH-77 CA-02 | retiro por HTTP tras el PUT, DELETE confirmado antes del 403 y sin fila', async t => {
  const studentId = await crearPerfil();
  await decidir(studentId, dece, 'HISTORIAL', 'ACEPTAR');
  const previos = [...objetosMinio.keys()];
  const storage = app.get<AlmacenamientoDocumentoPort>(DOCUMENTOS_STORAGE);
  const guardar = storage.guardar.bind(storage);
  const eliminar = t.mock.method(storage, 'eliminar');
  let clave = '';
  t.mock.method(storage, 'guardar', async (...args: Parameters<typeof guardar>) => {
    await guardar(...args);
    clave = args[0];
    assert.ok(objetosMinio.has(`ohana-private-docs/${clave}`));
    await decidir(studentId, dece, 'HISTORIAL', 'RETIRAR');
  });
  denegacionDocumento(await api.enviar('POST', '/documentos', 403, cargaDocumento(studentId)));
  assert.deepEqual(eliminar.mock.calls.map(c => c.arguments), [[clave]]);
  await comprobarSinAlta(studentId, previos);
});

void test('OH-77 CA-02 | el alta espera un retiro sin confirmar y relee HISTORIAL al adquirir la fila', async () => {
  const studentId = await crearPerfil();
  await decidir(studentId, dece, 'HISTORIAL', 'ACEPTAR');
  const previos = [...objetosMinio.keys()];
  const dbApi = app.get(Database);
  const retiro = diferida<void>();
  const bloqueado = conContexto(dbApi.pool, {
    institucion: dbApi.institucion, actor: { id: representante.id, rol: 'REPRESENTANTE' },
  }, async sql => {
    const perfiles = new PgPerfiles(sql);
    await perfiles.bloquear(studentId);
    await perfiles.guardarConsentimiento({
      perfilId: studentId, autorizanteId: representante.id, destinatarioId: dece.id,
      finalidad: 'HISTORIAL', decision: 'RETIRAR', version,
    });
    const { rows } = await sql.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    retiro.resolve();
    // La prevalidación ve el permiso anterior. Confirmar el retiro solo al observar
    // otra conexión esperando nuestro bloqueo real, sin depender de pausas fijas.
    const limite = Date.now() + 5000;
    do {
      const espera = await admin.query(`SELECT 1 FROM pg_stat_activity
        WHERE $1 = ANY(pg_blocking_pids(pid)) AND query LIKE '%FOR UPDATE%'`, [rows[0]!.pid]);
      if (espera.rowCount) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    } while (Date.now() < limite);
    assert.fail('La carga no esperó el bloqueo del retiro');
  });
  const alta = retiro.promise.then(() => api.enviar('POST', '/documentos', 403, cargaDocumento(studentId)));
  const [, respuesta] = await Promise.all([bloqueado, alta]);
  denegacionDocumento(respuesta);
  await comprobarSinAlta(studentId, previos);
});

void test('OH-77 | recupera la reserva si el PUT pierde la respuesta y MinIO rechaza los DELETE', async t => {
  const studentId = await crearPerfil();
  await decidir(studentId, dece, 'HISTORIAL', 'ACEPTAR');
  const storage = app.get<AlmacenamientoDocumentoPort>(DOCUMENTOS_STORAGE);
  const guardar = storage.guardar.bind(storage);
  const put = t.mock.method(storage, 'guardar', async (...args: Parameters<typeof guardar>) => {
    await guardar(...args);
    throw new ErrorDominio('indisponible');
  });
  const borrar = t.mock.method(storage, 'eliminar', () => Promise.reject(new ErrorDominio('indisponible')));
  const eventos = t.mock.method(console, 'error', () => undefined);
  await api.enviar('POST', '/documentos', 503, cargaDocumento(studentId));
  assert.equal(borrar.mock.callCount(), 3);
  assert.deepEqual(eventos.mock.calls.map(c => c.arguments), [[{ evento: 'MINIO_LIMPIEZA_PENDIENTE' }]]);
  const pendientes = await admin.query<{ object_key: string }>('SELECT object_key FROM pending_document_uploads');
  assert.equal(pendientes.rowCount, 1);
  const clave = pendientes.rows[0]!.object_key;
  const ruta = 'ohana-private-docs/' + clave;
  assert.ok(objetosMinio.has(ruta));
  assert.equal((await admin.query('SELECT 1 FROM private_documents WHERE object_key=$1', [clave])).rowCount, 0);
  put.mock.restore();
  borrar.mock.restore();
  await admin.query("UPDATE pending_document_uploads SET created_at=now()-interval '16 minutes' WHERE object_key=$1", [clave]);
  await api.enviar('POST', '/documentos', 201, cargaDocumento(studentId));
  assert.ok(!objetosMinio.has(ruta));
  assert.equal((await admin.query('SELECT 1 FROM pending_document_uploads')).rowCount, 0);
});

void test('OH-77 CA-03 | retiro durante descarga, listado filtrado y general sin metadatos ni binarios', async t => {
  const studentId = await crearPerfil();
  const token = dece.token;
  await decidir(studentId, dece, 'HISTORIAL', 'ACEPTAR');
  const { documento } = z.object({ documento: z.object({ id: z.uuidv4() }) }).parse(
    await api.enviar('POST', '/documentos', 201, cargaDocumento(studentId)),
  );
  const descargar = () => api.enviar('GET', '/documentos/{id}/contenido', 404,
    { token, path: { id: documento.id } });
  const storage = app.get<AlmacenamientoDocumentoPort>(DOCUMENTOS_STORAGE);
  const leer = storage.leer.bind(storage);
  t.mock.method(storage, 'leer', async (clave: string) => {
    const contenido = await leer(clave);
    await decidir(studentId, dece, 'HISTORIAL', 'RETIRAR');
    return contenido;
  });
  assert.equal(error.parse(await descargar()).code, 'NO_ENCONTRADO');
  const firmas = firmasMinio.length;
  denegacionDocumento(await api.enviar('GET', '/documentos', 403, { token, query: { studentId } }));
  const lista = z.object({ documentos: z.array(z.object({ id: z.uuid(), studentId: z.uuid().nullable() })) });
  const { documentos } = lista.parse(await api.enviar('GET', '/documentos', 200, { token }));
  assert.ok(documentos.every(d => d.id !== documento.id && d.studentId !== studentId));
  assert.equal(error.parse(await descargar()).message, 'Recurso no disponible.');
  assert.equal(firmasMinio.length, firmas);
});

void test('OH-35 G4 | un motor bloqueado o caído no retiene el perfil, el video ni los conteos', async t => {
  const id = await contextoAutorizado();
  const path = { id };
  const token = representante.token;
  const inicio = diferida<void>();
  const motor = t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar');
  motor.mock.mockImplementation(() => {
    inicio.resolve();
    return new Promise<never>(() => undefined);
  });
  const pendiente = analizar(id, 503);
  await Promise.race([inicio.promise, pendiente.then(() => assert.fail('No se inició el análisis'))]);
  const episodio = z.object({ video: z.string(), episodioId: z.uuid() }).parse(await registrarAbc(id));
  await api.enviar('GET', '/videos/{clave}', 200, { path: { clave: episodio.video.split('/').at(-1)! } });
  await api.enviar('PUT', valorar, 200, { token, path: { id, episodioId: episodio.episodioId }, body: { efectividad: 'SI' } });
  const esperado = { total: 4, si: 1, parcial: 0, no: 0, sinValoracion: 3 };
  assert.deepEqual(await api.enviar('GET', reporte, 200, { path, token }), esperado);
  assert.equal(motor.mock.calls[0]!.arguments[1].aborted, false);
  await pendiente;
  assert.equal(motor.mock.calls[0]!.arguments[1].aborted, true);
  motor.mock.mockImplementation(() => Promise.reject(new Error('detalle privado')));
  await analizar(id, 503);
  await registrarAbc(id);
  assert.deepEqual(await api.enviar('GET', reporte, 200, { path, token }),
    { ...esperado, total: 5, sinValoracion: 4 });
  assert.equal(motor.mock.callCount(), 2);
});

void test('OH-35 G2 | retirar el consentimiento durante el análisis impide entregar el borrador', async t => {
  const id = await contextoAutorizado();
  const inicio = diferida<void>();
  const respuesta = diferida<unknown>();
  t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar', () => {
    inicio.resolve();
    return respuesta.promise;
  });
  const pendiente = analizar(id, 403);
  await Promise.race([inicio.promise, pendiente.then(() => assert.fail('No se inició el análisis'))]);
  await consentir(id, 'RETIRAR');
  respuesta.resolve({ ajuste: 'ESPACIO_TRANQUILO' });
  await pendiente;
});

void test('OH-35 Gemini | integración E2E con servidor local cubre G1, G2, G3 y G4', async t => {
  type ModoGemini = 'normal' | 'diagnostico' | 'prosa' | 'error503' | 'lento';
  let modo: ModoGemini = 'normal';
  const inicioLento = diferida<void>();
  const peticiones: { method: string | undefined; url: string | undefined; apiKey: string | string[] | undefined; body: string }[] = [];

  const mockGemini = createServer((req: IncomingMessage, res) => {
    const trozos: Buffer[] = [];
    req.on('data', (chunk: Buffer) => { trozos.push(chunk); });
    req.on('end', () => {
      peticiones.push({
        method: req.method,
        url: req.url,
        apiKey: req.headers['x-goog-api-key'],
        body: Buffer.concat(trozos).toString('utf8'),
      });
      const responderJson = (status: number, body: string) => {
        if (res.writableEnded || res.destroyed) return;
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(body);
      };
      if (modo === 'error503') {
        responderJson(503, JSON.stringify({ error: { message: 'servicio no disponible' } }));
        return;
      }
      if (modo === 'lento') {
        inicioLento.resolve();
        const timer = setTimeout(() => responderJson(200, '{}'), 1500);
        res.on('close', () => clearTimeout(timer));
        return;
      }
      const texto = modo === 'diagnostico'
        ? JSON.stringify({ ajuste: 'Diagnóstico TEA: prescribir terapia' })
        : modo === 'prosa'
          ? 'Se sugiere evaluación clínica inmediata.'
          : JSON.stringify({ ajuste: 'ESPACIO_TRANQUILO' });
      responderJson(200, JSON.stringify({ candidates: [{ content: { parts: [{ text: texto }] } }] }));
    });
  });
  mockGemini.listen(0, '127.0.0.1');
  await once(mockGemini, 'listening');
  const address = mockGemini.address();
  assert.ok(address && typeof address !== 'string');
  t.after(async () => {
    mockGemini.closeAllConnections();
    await new Promise<void>(resolve => mockGemini.close(() => resolve()));
  });

  const clavesEnv = ['IA_PROVIDER', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_API_BASE_URL', 'GEMINI_TIMEOUT_MS'] as const;
  const envPrevio = Object.fromEntries(clavesEnv.map(k => [k, process.env[k]]));
  t.after(() => {
    for (const clave of clavesEnv) {
      const valor = envPrevio[clave];
      if (valor === undefined) delete process.env[clave];
      else process.env[clave] = valor;
    }
  });
  const clavePrueba = 'clave-sintetica-prueba';
  process.env.IA_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = clavePrueba;
  process.env.GEMINI_MODEL = 'gemini-2.5-flash';
  process.env.GEMINI_API_BASE_URL = `http://127.0.0.1:${address.port}`;
  process.env.GEMINI_TIMEOUT_MS = '200';

  const appGemini = await iniciar(0);
  t.after(() => appGemini.close());
  const clienteGemini = new ClienteContrato(await appGemini.getUrl(), api.spec);
  const auditoria = t.mock.method(console, 'info', () => undefined);

  // G2: con solo ANALISIS_LOCAL (sin ANALISIS_EXTERNO_IA), Gemini NO se invoca (0 llamadas HTTP).
  const id = await crearPerfil();
  await decidir(id, dece, 'HISTORIAL', 'ACEPTAR');
  await clienteGemini.enviar('POST', analisis, 403, { path: { id }, token: dece.token, body: { ambito: 'AULA' } });
  await consentir(id, 'ACEPTAR', 201, dece);
  await clienteGemini.enviar('POST', analisis, 403, { path: { id }, token: dece.token, body: { ambito: 'AULA' } });
  for (let i = 0; i < 3; i++) await registrarAbc(id);
  await clienteGemini.enviar('POST', analisis, 403, { path: { id }, token: dece.token, body: { ambito: 'AULA' } });
  assert.equal(peticiones.length, 0);
  for (const call of auditoria.mock.calls) {
    const evento = z.strictObject({ evento: z.literal('ANALISIS_EXTERNO_IA'), resultado: z.string() })
      .parse(call.arguments[0]);
    assert.ok(!JSON.stringify(evento).includes(id));
    assert.ok(!JSON.stringify(evento).includes(clavePrueba));
  }

  // Autorización externa explícita e independiente de ANALISIS_LOCAL.
  await consentirExterno(id, 'ACEPTAR', 201, dece, clienteGemini);
  const decisionesBase = await clienteGemini.enviar('GET', '/consentimientos', 200,
    { token: representante.token, query: { perfilId: id } });
  assert.ok(!JSON.stringify(decisionesBase).includes('ANALISIS_EXTERNO_IA'));
  const decisionesLocales = await clienteGemini.enviar('GET', permisoLocal, 200,
    { path: { id }, token: representante.token });
  assert.ok(!JSON.stringify(decisionesLocales).includes('ANALISIS_EXTERNO_IA'));
  const decisionesExternas = z.object({
    aviso: z.object({ finalidad: z.literal('ANALISIS_EXTERNO_IA') }),
    decisiones: z.array(z.object({ finalidad: z.literal('ANALISIS_EXTERNO_IA'), decision: z.literal('ACEPTAR') })).length(1),
  }).parse(await clienteGemini.enviar('GET', permisoExterno, 200, { path: { id }, token: representante.token }));
  assert.equal(decisionesExternas.aviso.finalidad, 'ANALISIS_EXTERNO_IA');

  // G1: con consentimiento externo vigente solo se envía la categoría anonimizada y se exige validación humana.
  const borrador = await clienteGemini.enviar('POST', analisis, 200,
    { path: { id }, token: dece.token, body: { ambito: 'AULA' } });
  const valido = z.object({
    estado: z.literal('PENDIENTE_VALIDACION_HUMANA'),
    requiereValidacionHumana: z.literal(true),
    exportable: z.literal(false),
    referencias: z.array(z.object({ tema: z.string() })).length(4),
  }).parse(borrador);
  assert.deepEqual(valido.referencias.map(r => r.tema), ['LOEI', 'DIAC', 'NEE', 'SALUD_MENTAL']);
  assert.equal(peticiones.length, 1);
  const unica = peticiones[0]!;
  assert.equal(unica.method, 'POST');
  assert.equal(unica.url, '/v1beta/models/gemini-2.5-flash:generateContent');
  assert.equal(unica.apiKey, clavePrueba);
  assert.ok(unica.body.includes('AMBIENTE'));
  for (const dato of [id, dece.id, representante.id, 'Sol', 'LLANTO', 'PAUSA', clavePrueba]) {
    assert.ok(!unica.body.includes(dato));
  }

  // G3: diagnósticos, prescripciones o prosa libre son rechazados con 502 BORRADOR_RECHAZADO.
  for (const salidaInvalida of ['diagnostico', 'prosa'] as const) {
    modo = salidaInvalida;
    const err = error.parse(await clienteGemini.enviar('POST', analisis, 502,
      { path: { id }, token: dece.token, body: { ambito: 'AULA' } }));
    assert.equal(err.code, 'BORRADOR_RECHAZADO');
  }

  // G4: ante 503 o timeout el análisis devuelve 503 sin bloquear crisis, video ni reporte básico.
  modo = 'error503';
  const err503 = error.parse(await clienteGemini.enviar('POST', analisis, 503,
    { path: { id }, token: dece.token, body: { ambito: 'AULA' } }));
  assert.equal(err503.code, 'ANALISIS_NO_DISPONIBLE');

  modo = 'lento';
  const pendiente = clienteGemini.enviar('POST', analisis, 503,
    { path: { id }, token: dece.token, body: { ambito: 'AULA' } });
  await Promise.race([inicioLento.promise, pendiente.then(() => assert.fail('No se inició la espera lenta'))]);
  const episodio = z.object({ video: z.string(), episodioId: z.uuid() }).parse(await clienteGemini.enviar('POST', '/crisis', 201, {
    token: representante.token,
    body: { perfilId: id, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' },
  }));
  await clienteGemini.enviar('GET', '/videos/{clave}', 200, { path: { clave: episodio.video.split('/').at(-1)! } });
  await clienteGemini.enviar('PUT', cierre, 200,
    { token: representante.token, path: { id, episodioId: episodio.episodioId }, body: { efectividad: 'SI' } });
  assert.deepEqual(await clienteGemini.enviar('GET', reporte, 200, { path: { id }, token: representante.token }),
    { total: 4, si: 1, parcial: 0, no: 0, sinValoracion: 3 });
  const errTimeout = error.parse(await pendiente);
  assert.equal(errTimeout.code, 'ANALISIS_NO_DISPONIBLE');
  // OH-31 CA-02. El mismo despliegue con el adaptador HTTP caído atiende ABC localmente.
  const llamadasABC = peticiones.length;
  modo = 'error503';
  const local = z.object({ video: z.string(), guia: z.string() });
  const intervenciones = [];
  for (let intento = 0; intento < 2; intento++) {
    intervenciones.push(local.parse(await clienteGemini.enviar('POST', '/crisis', 201,
      { token: representante.token, body: abc(id) })));
  }
  assert.deepEqual(intervenciones[0], intervenciones[1]);
  assert.match(intervenciones[0]!.video, /^\/api\/v1\/videos\//);
  assert.equal(peticiones.length, llamadasABC);

  // OH-40. Con el proveedor realmente conectado al doble HTTP, validar ambos fallos y el retiro.
  const ficha = await expediente(id);
  const pedirDiac = (estado: number) => clienteGemini.enviar('POST', diac, estado, {
    path: { id }, token: dece.token, body: { expedienteId: ficha, grado: 3 },
  });
  const respaldo = t.mock.method(appGemini.get(MotorPedagogicoLocal), 'analizar');
  for (const fallo of ['lento', 'error503'] as const) {
    modo = fallo;
    const llamadas = respaldo.mock.callCount();
    z.object({ respaldoLocal: z.literal(true), aprobado: z.literal(false) }).parse(await pedirDiac(200));
    assert.equal(respaldo.mock.callCount(), llamadas + 1);
    assert.equal(peticiones.at(-1)!.body, unica.body);
  }
  await consentir(id, 'RETIRAR');
  await pedirDiac(403);
  await consentir(id);
  modo = 'diagnostico';
  await pedirDiac(502);
  modo = 'normal';
  z.object({ respaldoLocal: z.literal(false) }).parse(await pedirDiac(200));
  assert.equal(respaldo.mock.callCount(), 2);

  // Retiro inmediato de ANALISIS_EXTERNO_IA: bloquea Gemini sin afectar crisis, reporte básico ni análisis local.
  const llamadasAntesDelRetiro = peticiones.length;
  await consentirExterno(id, 'RETIRAR', 201, dece, clienteGemini);
  await pedirDiac(403);
  await clienteGemini.enviar('POST', analisis, 403, { path: { id }, token: dece.token, body: { ambito: 'AULA' } });
  assert.equal(peticiones.length, llamadasAntesDelRetiro);
  await clienteGemini.enviar('POST', '/crisis', 201, {
    token: representante.token,
    body: { perfilId: id, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' },
  });
  assert.deepEqual(await clienteGemini.enviar('GET', reporte, 200, { path: { id }, token: representante.token }),
    { total: 7, si: 1, parcial: 0, no: 0, sinValoracion: 6 });
  await analizar(id, 200);
});

void test('OH-13 G1–G3 | cierre v1, orden por perfil y ausencia de valoración', async () => {
  const token = representante.token;
  const id = await crearPerfil();
  const otro = await crearPerfil();
  const recurso = z.object({ episodioId: z.uuidv4(), tecnica: z.string() });
  const orden = async (id: string) => api.enviar('GET', catalogo, 200, { token, path: { id } });
  const base = await api.enviar('GET', '/catalogo', 200);
  for (const body of [{}, { efectividad: null }, { efectividad: 'NO' }, { efectividad: 'PARCIAL' }, { efectividad: 'SI' }]) {
    const inicio = recurso.parse(await api.enviar('POST', '/crisis', 201, { token, body: abc(id) }));
    const path = { id, episodioId: inicio.episodioId };
    const respuesta = await api.enviar('PUT', cierre, 200, { token, path, body });
    const { episodio } = z.object({ episodio: z.object({
      perfilId: z.literal(id), id: z.literal(inicio.episodioId), tecnica: z.literal(inicio.tecnica),
      efectividad: z.literal(body.efectividad ?? null), valoradaEn: z.iso.datetime().nullable(),
      cerradoEn: z.iso.datetime(),
    }) }).parse(respuesta);
    if (body.efectividad == null) {
      assert.equal(episodio.valoradaEn, null);
      assert.deepEqual(await orden(id), base);
      await api.enviar('PUT', valorar, 400, { token, path, body });
      await api.enviar('PUT', valorar, 409, { token, path, body: { efectividad: 'NO' } });
    } else {
      assert.equal(episodio.valoradaEn, episodio.cerradoEn);
      const repetida = await api.enviar('PUT', valorar, 200, { token, path, body });
      z.object({ episodio: z.object({
        efectividad: z.literal(body.efectividad), valoradaEn: z.literal(episodio.valoradaEn),
      }) }).parse(repetida);
      await api.enviar('PUT', cierre, 409, { token, path, body: {} });
    }
  }
  const tecnicas = z.object({ recursos: z.array(z.object({ tecnica: z.string() })) });
  assert.deepEqual(tecnicas.parse(await orden(id)).recursos.map(r => r.tecnica), ['HORIZONTE', 'CIRCULO']);
  assert.deepEqual(await orden(otro), base);
  await api.enviar('GET', historial, 200, { token, path: { id } });
});

void test('OH-13 | autor, finalidad y retiro controlan cierre, valoración y catálogo con el mismo JWT', async () => {
  const id = await crearPerfil();
  const token = docente.token;
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  const inicio = await api.enviar('POST', '/crisis', 201, { token, body: abc(id) });
  const { episodioId } = z.object({ episodioId: z.uuidv4() }).parse(inicio);
  const path = { id, episodioId };
  const body = { efectividad: 'PARCIAL' };
  await api.enviar('GET', catalogo, 200, { token, path: { id } });
  for (const invalido of [{ efectividad: 'A VECES' }, { ...body, tecnica: 'OTRA' }, { ...body, perfilId }]) {
    await api.enviar('PUT', cierre, 400, { token, path, body: invalido });
  }
  await api.enviar('PUT', cierre, 404, { token: representante.token, path, body });
  await api.enviar('PUT', cierre, 404, { token, path: { id, episodioId: randomUUID() }, body });
  await decidir(id, dece, 'HISTORIAL', 'ACEPTAR');
  await decidir(id, docente, 'INTERVENCION', 'RETIRAR');
  for (const actor of [undefined, docente, dece, otra]) {
    const estado = actor ? 403 : 401;
    await api.enviar('GET', catalogo, estado, { token: actor?.token, path: { id } });
    for (const ruta of [valorar, cierre]) {
      await api.enviar('PUT', ruta, estado, { token: actor?.token, path, body });
    }
  }
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  await api.enviar('PUT', cierre, 200, { token, path, body });
});

void test('OH-76 | directorio escolar con dos instituciones en la misma base', async t => {
  const institucion = randomUUID();
  await admin.query("INSERT INTO institutions (id,name) VALUES ($1,'Directorio de prueba')", [institucion]);
  const anterior = process.env.OHANA_INSTITUTION_ID;
  t.after(() => { process.env.OHANA_INSTITUTION_ID = anterior; });
  process.env.OHANA_INSTITUTION_ID = institucion;
  const segunda = await iniciar(0);
  t.after(() => segunda.close());
  const url = await segunda.getUrl();
  const cliente = new ClienteContrato(url, api.spec);
  const inclusion = await aprovisionar('DECE_INCLUSION', cliente);
  const profesor = await aprovisionar('DOCENTE', cliente);
  const titular = await aprovisionar('REPRESENTANTE', cliente);
  const otro = randomUUID();
  const inicial = { id: randomUUID(), nombre: 'Inicial 2', age_segment: 'INFANTIL' };
  const superior = { id: randomUUID(), nombre: 'Superior', age_segment: 'ADOLESCENTE' };
  const vacio = { id: randomUUID(), nombre: 'Tercero', age_segment: 'INFANTIL' };
  for (const curso of [inicial, superior, vacio]) {
    await admin.query('INSERT INTO courses (institution_id,id,name,age_segment) VALUES ($1,$2,$3,$4)',
      [institucion, curso.id, curso.nombre, curso.age_segment]);
  }
  await admin.query("UPDATE users SET display_name='Docente Azul' WHERE id=$1", [profesor.id]);
  await admin.query(`INSERT INTO users (institution_id,id,role,correo,clave)
    VALUES ($1,$2,'DOCENTE','otro@example.test','ficticia')`, [institucion, otro]);
  const sol = { id: randomUUID(), alias: 'Sol', cursoId: inicial.id, cursoNombre: inicial.nombre };
  const luna = { id: randomUUID(), alias: 'Luna', cursoId: superior.id, cursoNombre: superior.nombre };
  await admin.query(`INSERT INTO students (institution_id,familia_id,id,course_id,alias,edad)
    VALUES ($1,$2,$3,$4,'Sol',4), ($1,$2,$5,$6,'Luna',14)`,
  [institucion, titular.id, sol.id, inicial.id, luna.id, superior.id]);
  await admin.query(`INSERT INTO clinical_records (institution_id,student_id,notes)
    VALUES ($1,$2,'Nota privada sintética')`, [institucion, sol.id]);
  await admin.query(`INSERT INTO teacher_assignments (institution_id,teacher_id,course_id,subject)
    VALUES ($1,$2,$3,'Arte'), ($1,$2,$3,'Lengua'), ($1,$4,$5,'Arte')`,
  [institucion, profesor.id, inicial.id, otro, superior.id]);
  const asignados = '/docentes/me/estudiantes';
  const token = inclusion.token;

  await t.test('OH-42 y OH-19 | una sesión válida de otra institución no puede leer ni escribir en el perfil', async () => {
    const id = await crearPerfil();
    await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
    const path = { id };
    const body = { texto: 'Observación de aula sintética.' };
    await api.enviar('POST', observaciones, 201, { path, token: docente.token, body });
    for (const actor of [inclusion, profesor]) {
      await cliente.enviar('GET', observaciones, 403, { token: actor.token, path });
      await cliente.enviar('POST', observaciones, 403, { token: actor.token, path, body });
    }
    await cliente.enviar('GET', expedientes, 403, { token, path });
    await cliente.enviar('POST', validarDiac, 403, { token, path, body: {
      expedienteId: await expediente(id), grado: 1, aprobado: true,
      campos: { objetivo: 'Participar', estrategia: 'Modelar', evaluacion: 'Registrar', apoyo: 'Pausa' },
    } });
  });

  await t.test('G1 | DECE solo ve su institución, con filtro opcional y curso vacío', async () => {
    assert.deepEqual(await cliente.enviar('GET', '/cursos', 200, { token }), { cursos: [inicial, superior, vacio] });
    assert.deepEqual(await cliente.enviar('GET', '/docentes', 200, { token }), {
      docentes: [{ id: profesor.id, nombre: 'Docente Azul' }, { id: otro, nombre: null }],
    });
    const listar = (cursoId?: string) => cliente.enviar('GET', '/estudiantes', 200,
      { token, query: cursoId ? { cursoId } : {} });
    assert.deepEqual(await listar(), { estudiantes: [luna, sol] });
    assert.deepEqual(await listar(inicial.id), { estudiantes: [sol] });
    assert.deepEqual(await listar(vacio.id), { estudiantes: [] });
  });

  await t.test('G2 | DOCENTE sin datos clínicos, duplicados ni asignaciones ajenas o revocadas', async () => {
    const sesion = { token: profesor.token };
    const listar = () => cliente.enviar('GET', asignados, 200, sesion);
    assert.deepEqual(await listar(), { estudiantes: [sol] });
    await cliente.enviar('GET', asignados, 400, { ...sesion, query: { docenteId: otro } });
    await admin.query(`INSERT INTO teacher_assignments (institution_id,teacher_id,course_id,subject)
      VALUES ($1,$2,$3,'Música')`, [institucion, profesor.id, superior.id]);
    assert.deepEqual(await listar(), { estudiantes: [luna, sol] });
    await admin.query('DELETE FROM teacher_assignments WHERE institution_id=$1 AND teacher_id=$2',
      [institucion, profesor.id]);
    assert.deepEqual(await listar(), { estudiantes: [] });
  });

  await t.test('G3 | errores uniformes ante JWT ausente o ajeno, rol, curso y parámetros no permitidos', async () => {
    for (const ruta of ['/cursos', '/docentes', '/estudiantes', asignados]) {
      await cliente.enviar('GET', ruta, 401);
      await cliente.enviar('GET', ruta, 401, { token: ruta === asignados ? docente.token : dece.token });
      await cliente.enviar('GET', ruta, 403, { token: titular.token });
      await cliente.enviar('GET', ruta, 403, { token: ruta === asignados ? inclusion.token : profesor.token });
      await cliente.enviar('GET', ruta, 400, {
        token: ruta === asignados ? profesor.token : token, query: { institutionId: app.get(Database).institucion },
      });
    }
    for (const cursoId of [inicial.id, randomUUID()]) {
      await api.enviar('GET', '/estudiantes', 403, { token: dece.token, query: { cursoId } });
    }
    for (const cursoId of ['', 'dato-privado']) {
      await cliente.enviar('GET', '/estudiantes', 400, { token, query: { cursoId } });
    }
    const repetido = await fetch(url + '/api/v1/estudiantes?cursoId=' + inicial.id + '&cursoId=' + superior.id,
      { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(repetido.status, 400);
    assert.equal(error.parse(await repetido.json()).message, 'Revisa los datos enviados.');
    const inexistente = await fetch(url + '/api/v1/docentes/' + otro + '/estudiantes',
      { headers: { Authorization: 'Bearer ' + profesor.token } });
    assert.equal(inexistente.status, 404);
    assert.equal(error.parse(await inexistente.json()).message, 'Recurso no disponible.');
  });
});

void test('OH-43 | importacion Excel/CSV con vista previa, idempotencia y resguardo privado en MinIO', async t => {
  const instA = '00000000-0000-4000-8000-000000000001';
  const instB = randomUUID();
  const cursoB = randomUUID();
  await admin.query("INSERT INTO institutions (id,name) VALUES ($1,'Colegio B')", [instB]);
  await admin.query(`INSERT INTO courses (institution_id,id,name,age_segment,intake)
    VALUES ($1,$2,'Inicial 1','INFANTIL',true)`, [instB, cursoB]);

  const previaInst = process.env.OHANA_INSTITUTION_ID;
  process.env.OHANA_INSTITUTION_ID = instB;
  const appB = await iniciar(0);
  if (previaInst === undefined) delete process.env.OHANA_INSTITUTION_ID;
  else process.env.OHANA_INSTITUTION_ID = previaInst;
  const apiB = new ClienteContrato(await appB.getUrl(), api.spec);

  try {
    const deceB = await aprovisionar('DECE_INCLUSION', apiB);
    const psicologoACorreo = randomUUID() + '@example.test';
    const psicologoAClave = randomUUID();
    const altaPsiA = await api.enviar('POST', '/auth/registro', 201,
      { body: { correo: psicologoACorreo, clave: psicologoAClave, rol: 'FAMILIA' } });
    const psiAId = z.object({ id: z.uuid() }).parse(altaPsiA).id;
    await admin.query("UPDATE users SET role='PSICOLOGO' WHERE id=$1", [psiAId]);
    const psiA = cuenta.parse(await api.enviar('POST', '/auth/login', 200,
      { body: { correo: psicologoACorreo, clave: psicologoAClave } }));

    await t.test('C1 | vista previa CSV/XLSX informa duplicados y grados invalidos sin escribir datos', async () => {
      const antes = await admin.query<{ total: string }>('SELECT count(*) AS total FROM students WHERE institution_id=$1', [instA]);
      const wb = new ExcelJS.Workbook();
      const hoja = wb.addWorksheet('Estudiantes');
      hoja.addRow(['claveExterna', 'alias', 'edad', 'cursoNombre']);
      hoja.addRow(['OH43-DUP-1', 'Nube', 5, 'Ingreso v1']);
      hoja.addRow(['OH43-DUP-1', 'Tierra', 6, 'Ingreso v1']);
      hoja.addRow(['OH43-BAD-1', 'Aire', 7, 'Grado Inexistente']);
      const xlsx = Buffer.from(await wb.xlsx.writeBuffer());

      const vista = z.object({
        totalFilas: z.int(),
        validas: z.int(),
        invalidas: z.int(),
        duplicadasEnArchivo: z.int(),
        errores: z.array(z.object({ fila: z.int(), codigo: z.string() })),
      }).parse(await api.enviar('POST', '/importaciones/estudiantes/vista-previa', 200, {
        token: dece.token,
        body: { formato: 'XLSX', contenidoBase64: xlsx.toString('base64') },
      }));
      assert.equal(vista.totalFilas, 3);
      assert.equal(vista.validas, 1);
      assert.equal(vista.invalidas, 2);
      assert.equal(vista.duplicadasEnArchivo, 1);
      assert.deepEqual(vista.errores.map(e => `${e.fila}:${e.codigo}`).sort(),
        ['3:DUPLICADA_EN_ARCHIVO', '4:CURSO_INVALIDO']);

      const despues = await admin.query<{ total: string }>('SELECT count(*) AS total FROM students WHERE institution_id=$1', [instA]);
      assert.equal(despues.rows[0]?.total, antes.rows[0]?.total);
      await api.enviar('POST', '/importaciones/estudiantes/confirmar', 422, {
        token: dece.token,
        headers: { 'Idempotency-Key': randomUUID() },
        body: { formato: 'XLSX', contenidoBase64: xlsx.toString('base64') },
      });
      await api.enviar('POST', '/importaciones/estudiantes/vista-previa', 403, {
        token: docente.token,
        body: { formato: 'XLSX', contenidoBase64: xlsx.toString('base64') },
      });
    });

    await t.test('C2 | confirmacion y reintento de lote valido aislan la institucion y no duplican', async () => {
      const claveLote = randomUUID();
      const wb = new ExcelJS.Workbook();
      const hoja = wb.addWorksheet('Estudiantes');
      hoja.addRow(['claveExterna', 'alias', 'edad', 'cursoNombre']);
      hoja.addRow(['OH43-OK-1', 'Rio Azul', 5, 'Ingreso v1']);
      hoja.addRow(['OH43-OK-2', 'Mar Claro', 8, 'Ingreso v1']);
      const xlsx = Buffer.from(await wb.xlsx.writeBuffer());
      const body = { formato: 'XLSX', contenidoBase64: xlsx.toString('base64') };

      const primero = z.object({
        importId: z.uuidv4(), reintento: z.boolean(), aceptados: z.int(), yaRegistrados: z.int(),
      }).parse(await api.enviar('POST', '/importaciones/estudiantes/confirmar', 201, {
        token: dece.token, headers: { 'Idempotency-Key': claveLote }, body,
      }));
      assert.equal(primero.reintento, false);
      assert.equal(primero.aceptados, 2);

      const reintento = z.object({
        importId: z.uuidv4(), reintento: z.boolean(), aceptados: z.int(), yaRegistrados: z.int(),
      }).parse(await api.enviar('POST', '/importaciones/estudiantes/confirmar', 201, {
        token: dece.token, headers: { 'Idempotency-Key': claveLote }, body,
      }));
      assert.equal(reintento.importId, primero.importId);
      assert.equal(reintento.reintento, true);
      assert.equal(reintento.aceptados, 0);
      assert.equal(reintento.yaRegistrados, 2);

      await api.enviar('POST', '/importaciones/estudiantes/confirmar', 409, {
        token: dece.token,
        headers: { 'Idempotency-Key': claveLote },
        body: { formato: 'CSV', contenidoBase64: Buffer.from('claveExterna,alias,edad,cursoNombre\nX,Otro,5,Ingreso v1\n').toString('base64') },
      });
      await api.enviar('POST', '/importaciones/estudiantes/confirmar', 409, {
        token: dece.token,
        headers: { 'Idempotency-Key': randomUUID() },
        body,
      });

      const conteoA = await admin.query<{ total: string }>(
        "SELECT count(*) AS total FROM imported_students_map WHERE institution_id=$1 AND external_key IN ('OH43-OK-1','OH43-OK-2')",
        [instA],
      );
      const conteoB = await admin.query<{ total: string }>(
        "SELECT count(*) AS total FROM imported_students_map WHERE institution_id=$1",
        [instB],
      );
      assert.equal(conteoA.rows[0]?.total, '2');
      assert.equal(conteoB.rows[0]?.total, '0');

      // Dos confirmaciones concurrentes con distinta Idempotency-Key y la misma claveExterna: 201 + 409 (nunca 500).
      const csvConc = {
        formato: 'CSV',
        contenidoBase64: Buffer.from('claveExterna,alias,edad,cursoNombre,familiaId\n'
          + `OH43-CONC-1,Viento,6,Ingreso v1,${representante.id}\n`, 'utf8').toString('base64'),
      };
      const [r1, r2] = await Promise.all([
        fetch(await app.getUrl() + '/api/v1/importaciones/estudiantes/confirmar', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + dece.token,
            'Content-Type': 'application/json',
            'Idempotency-Key': randomUUID(),
          },
          body: JSON.stringify(csvConc),
        }),
        fetch(await app.getUrl() + '/api/v1/importaciones/estudiantes/confirmar', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + dece.token,
            'Content-Type': 'application/json',
            'Idempotency-Key': randomUUID(),
          },
          body: JSON.stringify(csvConc),
        }),
      ]);
      assert.deepEqual([r1.status, r2.status].sort((x, y) => x - y), [201, 409]);

      // familiaId ajena (de institucion B) se rechaza en vista previa sin escribir datos.
      const csvAjena = {
        formato: 'CSV',
        contenidoBase64: Buffer.from('claveExterna,alias,edad,cursoNombre,familiaId\n'
          + `OH43-FAM-B,Eco,6,Ingreso v1,${deceB.id}\n`, 'utf8').toString('base64'),
      };
      const vistaAjena = z.object({
        errores: z.array(z.object({ codigo: z.string() })),
      }).parse(await api.enviar('POST', '/importaciones/estudiantes/vista-previa', 200, {
        token: dece.token, body: csvAjena,
      }));
      assert.deepEqual(vistaAjena.errores.map(e => e.codigo), ['FAMILIA_NO_ENCONTRADA']);

      // Cursos cuyo nombre coincide al normalizar ("Inicial 1" vs "inicial 1") se rechazan como CURSO_AMBIGUO.
      await admin.query(`INSERT INTO courses (institution_id,id,name,age_segment,intake)
        VALUES ($1,$2,'inicial 1','INFANTIL',false)`, [instB, randomUUID()]);
      const csvAmbiguo = {
        formato: 'CSV',
        contenidoBase64: Buffer.from('claveExterna,alias,edad,cursoNombre\nOH43-AMB-1,Bruma,6,Inicial 1\n', 'utf8').toString('base64'),
      };
      const vistaAmbigua = z.object({
        errores: z.array(z.object({ codigo: z.string() })),
      }).parse(await apiB.enviar('POST', '/importaciones/estudiantes/vista-previa', 200, {
        token: deceB.token, body: csvAmbiguo,
      }));
      assert.deepEqual(vistaAmbigua.errores.map(e => e.codigo), ['CURSO_AMBIGUO']);
      await apiB.enviar('POST', '/importaciones/estudiantes/confirmar', 422, {
        token: deceB.token, headers: { 'Idempotency-Key': randomUUID() }, body: csvAmbiguo,
      });

      // Edad fuera del rango contractual 3..8 (ej. 10) se rechaza en vista previa y confirmar.
      const csvEdadInvalida = {
        formato: 'CSV',
        contenidoBase64: Buffer.from('claveExterna,alias,edad,cursoNombre\nOH43-EDAD-10,Norte,10,Ingreso v1\n', 'utf8').toString('base64'),
      };
      const vistaEdadInvalida = z.object({
        errores: z.array(z.object({ codigo: z.string() })),
      }).parse(await api.enviar('POST', '/importaciones/estudiantes/vista-previa', 200, {
        token: dece.token, body: csvEdadInvalida,
      }));
      assert.deepEqual(vistaEdadInvalida.errores.map(e => e.codigo), ['EDAD_INVALIDA']);
      await api.enviar('POST', '/importaciones/estudiantes/confirmar', 422, {
        token: dece.token, headers: { 'Idempotency-Key': randomUUID() }, body: csvEdadInvalida,
      });

      // Estudiante importado (OH43-CONC-1, edad 6) cumple el contrato OpenAPI en GET/PUT /ninos.
      const concRow = await admin.query<{ student_id: string }>(
        "SELECT student_id FROM imported_students_map WHERE institution_id=$1 AND external_key='OH43-CONC-1'",
        [instA],
      );
      const idImportado = concRow.rows[0]?.student_id;
      assert.ok(idImportado);
      await api.enviar('POST', '/consentimientos', 201, {
        token: representante.token,
        body: { ...aceptacion, perfilId: idImportado, destinatarioId: representante.id, finalidad: 'REGISTRO_ABC' },
      });
      const listadoNinos = z.object({
        perfiles: z.array(z.object({ id: z.uuidv4(), edad: z.int() })),
      }).parse(await api.enviar('GET', '/ninos', 200, { token: representante.token }));
      assert.equal(listadoNinos.perfiles.find(n => n.id === idImportado)?.edad, 6);
      const detalleNino = z.object({
        perfil: z.object({ id: z.uuidv4(), edad: z.int() }),
      }).parse(await api.enviar('GET', '/ninos/{id}', 200, { token: representante.token, path: { id: idImportado } }));
      assert.equal(detalleNino.perfil.edad, 6);
      await api.enviar('PUT', '/ninos/{id}', 200, {
        token: representante.token,
        path: { id: idImportado },
        body: { alias: 'Viento', edad: 6 },
      });
    });

    await t.test('C3 | documento privado es exclusivo de DECE_INCLUSION, bloquea audio/PDF truncado y niega acceso desde B', async () => {
      // PDF > 150 KiB confirma que el limite ampliado solo aplica a rutas de archivos.
      const pdfGrande = Buffer.concat([
        Buffer.from('%PDF-1.4\n', 'ascii'),
        Buffer.alloc(160 * 1024, 0x20),
        Buffer.from('\n%%EOF\n', 'ascii'),
      ]);
      const subidaInst = z.object({
        documento: z.strictObject({
          id: z.uuidv4(),
          studentId: z.uuidv4().nullable(),
          contentType: z.literal('application/pdf'),
          sizeBytes: z.int(),
          sha256: z.string(),
          createdAt: z.string(),
        }),
      }).parse(await api.enviar('POST', '/documentos', 201, {
        token: dece.token,
        body: { contentType: 'application/pdf', contenidoBase64: pdfGrande.toString('base64') },
      }));
      assert.ok(firmasMinio.length > 0 && firmasMinio.every(f => f.startsWith('AWS4-HMAC-SHA256 ')));
      assert.equal(subidaInst.documento.sizeBytes, pdfGrande.length);
      assert.equal('objectKey' in subidaInst.documento, false);
      assert.equal('url' in subidaInst.documento, false);

      // Perfil vinculado a representante para comprobar que PSICOLOGO no accede ni con consentimientos.
      const estConTitular = await crearPerfil();
      await decidir(estConTitular, dece, 'HISTORIAL', 'ACEPTAR');
      const subidaEst = z.object({ documento: z.object({ id: z.uuidv4() }) }).parse(
        await api.enviar('POST', '/documentos', 201, {
          token: dece.token,
          body: { studentId: estConTitular, contentType: 'application/pdf', contenidoBase64: pdfGrande.toString('base64') },
        }),
      );

      // DECE_INCLUSION lista y descarga sus documentos con cabeceras seguras.
      const listadoDece = z.object({ documentos: z.array(z.object({ id: z.uuidv4() })) }).parse(
        await api.enviar('GET', '/documentos', 200, { token: dece.token }),
      );
      assert.ok(listadoDece.documentos.some(d => d.id === subidaInst.documento.id));
      assert.ok(listadoDece.documentos.some(d => d.id === subidaEst.documento.id));

      const resDescargaDece = await fetch(await app.getUrl() + `/api/v1/documentos/${subidaEst.documento.id}/contenido`, {
        headers: { Authorization: 'Bearer ' + dece.token },
      });
      assert.equal(resDescargaDece.status, 200);
      assert.equal(resDescargaDece.headers.get('cache-control'), 'no-store');
      assert.equal(resDescargaDece.headers.get('x-content-type-options'), 'nosniff');
      assert.match(resDescargaDece.headers.get('content-disposition') ?? '', /^attachment; filename="/);
      assert.ok(Buffer.from(await resDescargaDece.arrayBuffer()).equals(pdfGrande));

      // Incluso con ambos consentimientos vigentes (INTERVENCION + HISTORIAL), PSICOLOGO recibe 403 sin tocar MinIO.
      await decidir(estConTitular, psiA, 'INTERVENCION', 'ACEPTAR');
      await decidir(estConTitular, psiA, 'HISTORIAL', 'ACEPTAR');
      const firmasAntesPsi = firmasMinio.length;
      await api.enviar('GET', '/documentos', 403, { token: psiA.token });
      await api.enviar('GET', '/documentos/{id}/contenido', 403,
        { token: psiA.token, path: { id: subidaInst.documento.id } });
      await api.enviar('GET', '/documentos/{id}/contenido', 403,
        { token: psiA.token, path: { id: subidaEst.documento.id } });
      const pdfMinimo = Buffer.from('%PDF-1.4\n%ohana\n%%EOF\n', 'ascii');
      await api.enviar('POST', '/documentos', 403, {
        token: psiA.token,
        body: { contentType: 'application/pdf', contenidoBase64: pdfMinimo.toString('base64') },
      });
      await api.enviar('POST', '/documentos', 403, {
        token: psiA.token,
        body: {
          studentId: estConTitular,
          contentType: 'application/pdf',
          contenidoBase64: pdfMinimo.toString('base64'),
        },
      });
      assert.equal(firmasMinio.length, firmasAntesPsi);

      // DOCENTE y FAMILIA no pueden listar ni descargar documentos privados.
      await api.enviar('GET', '/documentos', 403, { token: docente.token });
      await api.enviar('GET', '/documentos/{id}/contenido', 403,
        { token: familia.token, path: { id: subidaInst.documento.id } });

      // Otra institucion no ve la referencia ni puede descargar el archivo ni obtiene URL publica.
      const firmasAntesB = firmasMinio.length;
      denegacionDocumento(await apiB.enviar('POST', '/documentos', 403, cargaDocumento(estConTitular, deceB)));
      denegacionDocumento(await apiB.enviar('GET', '/documentos', 403,
        { token: deceB.token, query: { studentId: estConTitular } }));
      const listadoB = z.object({ documentos: z.array(z.unknown()) }).parse(
        await apiB.enviar('GET', '/documentos', 200, { token: deceB.token }),
      );
      assert.equal(listadoB.documentos.length, 0);
      const denegadoB = await apiB.enviar('GET', '/documentos/{id}/contenido', 404,
        { token: deceB.token, path: { id: subidaEst.documento.id } });
      assert.equal(error.parse(denegadoB).message, 'Recurso no disponible.');
      assert.equal(firmasMinio.length, firmasAntesB);

      // Audio de crisis, audio disfrazado de PDF y PDF truncado se rechazan.
      const mp3 = Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00audio-sintetico', 'binary');
      await api.enviar('POST', '/documentos', 400, {
        token: dece.token,
        body: { contentType: 'audio/mpeg', contenidoBase64: mp3.toString('base64') },
      });
      await api.enviar('POST', '/documentos', 400, {
        token: dece.token,
        body: { contentType: 'application/pdf', contenidoBase64: mp3.toString('base64') },
      });
      await api.enviar('POST', '/documentos', 400, {
        token: dece.token,
        body: { contentType: 'application/pdf', contenidoBase64: Buffer.from('%PDF-', 'ascii').toString('base64') },
      });
    });
  } finally {
    await appB.close();
  }
});

void test('OH-40 G1 | voz rechazada cierra la conexión aunque el emisor no termine el cuerpo', async t => {
  const id = await crearPerfil();
  const url = new URL(await app.getUrl());
  const reconocer = t.mock.method(app.get<VozLocalPort>(VOZ_LOCAL), 'reconocer');
  const rechazar = async (estado: number, token?: string, tipo = 'audio/pcm', bytes = 16, query = '') => {
    const socket = connect(Number(url.port), url.hostname);
    let respuesta = '';
    socket.setEncoding('utf8');
    socket.on('data', (datos: string) => { respuesta += datos; });
    socket.setTimeout(5000, () => socket.destroy(new Error('El servidor dejó abierta la carga de voz')));
    try {
      const cierre = once(socket, 'close');
      socket.write(`POST /api/v1/ninos/${id}/voz${query} HTTP/1.1\r\nHost: ${url.host}\r\n` +
        'Connection: keep-alive\r\nTransfer-Encoding: chunked\r\n' +
        (token ? `Authorization: Bearer ${token}\r\n` : '') +
        `Content-Type: ${tipo}\r\n\r\n${bytes.toString(16)}\r\n`);
      socket.write(Buffer.alloc(bytes));
      socket.write('\r\n'); // Sin chunk final ni FIN del cliente. El servidor debe cerrar primero.
      await cierre;
      assert.ok(respuesta.startsWith(`HTTP/1.1 ${estado} `), respuesta);
      assert.match(respuesta, /\r\nconnection: close\r\n/i);
      assert.match(respuesta, /"traceId":/);
    } finally {
      socket.destroy();
    }
  };
  await rechazar(401);
  // Un cuerpo completo de tamaño máximo también debe recibir el JSON antes del cierre, incluso en Windows.
  const rechazo = await api.enviar('POST', voz, 401, { path: { id }, pcm: Buffer.alloc(256000) });
  assert.equal(error.parse(rechazo).code, 'NO_AUTENTICADO');
  await rechazar(403, docente.token);
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  await rechazar(400, docente.token, 'application/json');
  await rechazar(413, docente.token, 'audio/pcm', 256001);
  await rechazar(403, dece.token, 'audio/pcm', 16, '?modo=libre');
  await rechazar(413, docente.token, 'audio/pcm', 256001, '?modo=libre');
  assert.equal(reconocer.mock.callCount(), 0);
});

void test('OH-40 G1 | dictado, timeout y desconexión vacían RAM sin registrar ABC', { timeout: 30000 }, async t => {
  const id = await crearPerfil();
  const path = { id };
  const token = docente.token;
  const real = Boolean(process.env.VOSK_LIBRARY && process.env.VOSK_MODEL);
  const pcm = real ? vozSintetica() : Buffer.alloc(16000, 42);
  t.after(() => { pcm.fill(0); });
  const reconocer = t.mock.method(app.get<VozLocalPort>(VOZ_LOCAL), 'reconocer');
  if (!real) reconocer.mock.mockImplementation(() => Promise.resolve(observado));
  const ia = t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar');
  const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(m => t.mock.method(console, m));
  await api.enviar('POST', voz, 401, { path, pcm });
  await api.enviar('POST', voz, 403, { path, token, pcm });
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  await api.enviar('POST', voz, 403, { path, token: representante.token, pcm });
  await api.enviar('POST', voz, 400, { path, token, body: { audio: 'prohibido' } });
  await api.enviar('POST', voz, 400, { path, token, pcm: Buffer.alloc(3) });
  await api.enviar('POST', voz, 413, { path, token, pcm: Buffer.alloc(256002) });
  assert.equal(reconocer.mock.callCount(), 0);
  const enviar = (estado: number) => api.enviar('POST', voz, estado, { path, token, pcm });
  assert.deepEqual(await enviar(200), { student_id: id, abc: observado, registrado: false, requiereValidacionHumana: true });
  const borrado = () => {
    const [buffer] = reconocer.mock.calls.at(-1)!.arguments;
    assert.equal(buffer.length, pcm.length);
    assert.ok(buffer.every(b => b === 0));
  };
  borrado();
  reconocer.mock.mockImplementation(() => Promise.resolve({ ...observado, texto: 'reservado' }));
  await enviar(422);
  borrado();
  const entrada = diferida<void>();
  const cancelado = diferida<void>();
  reconocer.mock.mockImplementation((buffer: Buffer, signal: AbortSignal) => {
    assert.ok(buffer.equals(pcm));
    entrada.resolve();
    signal.addEventListener('abort', () => cancelado.resolve(), { once: true });
    return new Promise<never>(() => undefined);
  });
  const control = new AbortController();
  const pendiente = fetch(await app.getUrl() + '/api/v1/ninos/' + id + '/voz', {
    method: 'POST', body: pcm, signal: control.signal,
    headers: { 'Content-Type': 'audio/pcm', Authorization: 'Bearer ' + token },
  });
  await Promise.race([entrada.promise, pendiente.then(() => assert.fail('No llegó al reconocedor'))]);
  control.abort();
  await assert.rejects(pendiente, { name: 'AbortError' });
  await cancelado.promise;
  borrado();
  await enviar(503);
  borrado();
  assert.equal(reconocer.mock.calls.at(-1)!.arguments[1].aborted, true);
  assert.equal(ia.mock.callCount(), 0);
  assert.ok(logs.every(l => l.mock.callCount() === 0));
  assert.equal((await admin.query('SELECT 1 FROM registros_crisis_abc WHERE perfil_id=$1', [id])).rowCount, 0);
  t.diagnostic(real ? 'Vosk local con voz sintetizada en RAM' : 'Puerto de voz sustituido con PCM sintético');
});

void test('OH-41 y OH-42 | dictado libre por rol, editable, sin registro y con retiro durante la lectura', async t => {
  const id = await crearPerfil();
  const path = { id };
  const query = { modo: 'libre' };
  const pcm = Buffer.alloc(3200, 27);
  t.after(() => { pcm.fill(0); });
  const texto = 'Solicitó una mesa junto a la ventana.';
  const reconocer = t.mock.method(app.get<VozLocalPort>(VOZ_LOCAL), 'reconocer');
  const motor = t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar');
  const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(m => t.mock.method(console, m));
  const dictar = (actor: Cuenta, estado: number) =>
    api.enviar('POST', voz, estado, { path, token: actor.token, query, pcm });
  await api.enviar('POST', voz, 401, { path, query, pcm });
  for (const actor of [representante, docente, dece]) await dictar(actor, 403);
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  await decidir(id, dece, 'HISTORIAL', 'ACEPTAR');
  await api.enviar('POST', voz, 403, { path, token: dece.token, pcm });
  await api.enviar('POST', voz, 400, { path, token: docente.token, pcm, query: { modo: 'invalido' } });
  await api.enviar('POST', voz, 400, { path, token: docente.token, pcm, query: { ...query, guardar: 'true' } });
  assert.equal(reconocer.mock.callCount(), 0);
  if (process.env.VOSK_LIBRARY && process.env.VOSK_MODEL) {
    const sintetica = vozSintetica('hoy el grupo trabaja en clase');
    try {
      const salida = await api.enviar('POST', voz, 200, { path, token: dece.token, query, pcm: sintetica });
      z.strictObject({
        student_id: z.literal(id), texto: z.string().trim().min(1), editable: z.literal(true), registrado: z.literal(false),
      }).parse(salida);
      t.diagnostic('Vosk libre local con voz sintetizada en RAM');
    } finally {
      sintetica.fill(0);
    }
  }
  reconocer.mock.mockImplementation(() => Promise.resolve({ texto }));
  for (const actor of [docente, dece]) {
    assert.deepEqual(await dictar(actor, 200), { student_id: id, texto, editable: true, registrado: false });
    const [buffer, , modo] = reconocer.mock.calls.at(-1)!.arguments;
    assert.equal(modo, 'libre');
    assert.ok(buffer.every(b => b === 0));
    assert.deepEqual(await api.enviar('GET', observaciones, 200, { path, token: actor.token }), { observaciones: [] });
  }
  const entrada = diferida<void>();
  const terminar = diferida<{ texto: string }>();
  reconocer.mock.mockImplementationOnce(() => { entrada.resolve(); return terminar.promise; });
  const pendiente = dictar(dece, 403);
  await Promise.race([entrada.promise, pendiente.then(() => assert.fail('No se inició el dictado'))]);
  await decidir(id, dece, 'HISTORIAL', 'RETIRAR');
  terminar.resolve({ texto });
  const denegado = error.parse(await pendiente);
  assert.equal(denegado.code, 'ACCESO_DENEGADO');
  assert.ok(!JSON.stringify(denegado).includes(texto));
  assert.equal(motor.mock.callCount(), 0);
  for (const log of logs) assert.ok(!JSON.stringify(log.mock.calls.map(c => c.arguments)).includes(texto));
  assert.equal((await admin.query('SELECT 1 FROM registros_crisis_abc WHERE perfil_id=$1', [id])).rowCount, 0);
  assert.equal((await admin.query('SELECT 1 FROM clinical_records WHERE student_id=$1', [id])).rowCount, 0);
});

void test('OH-42 | observaciones por perfil, autor de sesión, asignación y permisos revocables', async t => {
  const id = await crearPerfil();
  const path = { id };
  const texto = 'Siguió la secuencia con apoyo visual.';
  const body = { texto };
  const crear = (actor: Cuenta, estado: number) =>
    api.enviar('POST', observaciones, estado, { token: actor.token, path, body });
  const listar = (actor: Cuenta, estado: number) =>
    api.enviar('GET', observaciones, estado, { token: actor.token, path });
  const registro = z.strictObject({
    id: z.uuidv4(), ninoId: z.literal(id), autorId: z.uuidv4(), texto: z.literal(texto), fecha: z.iso.datetime(),
  });
  const logs = (['info', 'warn', 'error'] as const).map(m => t.mock.method(console, m));
  await api.enviar('GET', observaciones, 401, { path });
  await api.enviar('POST', observaciones, 401, { path, body });
  const sinCurso = await aprovisionar('DOCENTE');
  await decidir(id, sinCurso, 'INTERVENCION', 'ACEPTAR');
  for (const actor of [docente, dece, representante, sinCurso]) {
    await crear(actor, 403);
    await listar(actor, 403);
  }
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  await decidir(id, dece, 'HISTORIAL', 'ACEPTAR');
  await expediente(id);
  const sesion = { token: docente.token, path };
  for (const invalido of [{ ...body, autorId: dece.id }, { ...body, audio: 'pcm' }, { texto: '  ' }]) {
    const r = await api.enviar('POST', observaciones, 400, { ...sesion, body: invalido });
    assert.equal(error.parse(r).code, 'ENTRADA_INVALIDA');
    assert.ok(!JSON.stringify(r).includes(texto));
  }
  await api.enviar('GET', observaciones, 400, { ...sesion, query: { ninoId: randomUUID() } });
  assert.deepEqual(await listar(docente, 200), { observaciones: [] });
  const primera = registro.parse(await crear(docente, 201));
  assert.equal(primera.autorId, docente.id);
  assert.deepEqual(await listar(dece, 200), { observaciones: [primera] });
  const segunda = registro.parse(await crear(dece, 201));
  assert.equal(segunda.autorId, dece.id);
  assert.notEqual(primera.id, segunda.id);
  assert.deepEqual(await api.enviar('GET', observaciones, 200, { ...sesion, query: { limite: '1', desde: '1' } }),
    { observaciones: [primera] });
  const otro = await crearPerfil();
  await decidir(otro, docente, 'INTERVENCION', 'ACEPTAR');
  assert.deepEqual(await api.enviar('GET', observaciones, 200, { ...sesion, path: { id: otro } }), { observaciones: [] });
  await decidir(id, docente, 'INTERVENCION', 'RETIRAR');
  await decidir(id, dece, 'HISTORIAL', 'RETIRAR');
  for (const actor of [docente, dece]) {
    await listar(actor, 403);
    await crear(actor, 403);
  }
  for (const log of logs) assert.ok(!JSON.stringify(log.mock.calls.map(c => c.arguments)).includes(texto));
});

void test('OH-42 | el chat pide precisión ante una consulta ajena aunque haya una pauta de ruido', async t => {
  const id = await crearPerfil();
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  await admin.query(`INSERT INTO classroom_guidelines (institution_id,student_id,subject,guidance,authorized)
    SELECT institution_id,id,'Arte','Ruido de prueba',true FROM students WHERE id=$1`, [id]);
  const preguntar = async (consulta: string) => {
    const respuesta = await api.enviar('POST', chat, 200, { token: docente.token, path: { id }, body: { consulta } });
    return z.object({ student_id: z.literal(id), respuesta: z.string() }).parse(respuesta).respuesta;
  };
  const local = t.mock.method(app.get(MotorPedagogicoLocal), 'analizar');
  const externo = t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar');
  const aclaracion = await preguntar('¿Cómo le enseño a sumar?');
  assert.match(aclaracion, /precisar/i);
  assert.doesNotMatch(aclaracion, /ruido/i);
  assert.equal(local.mock.callCount(), 0);
  assert.match(await preguntar('¿Qué hago si llora?'), /llanto/i);
  assert.match(await preguntar('cuando cambiamos de actividad'), /cambio/i);
  assert.equal(externo.mock.callCount(), 0);
});

void test('OH-40 G2 | chat con dos student_id, respuesta tardía, sin asignación y 403 uniforme', async t => {
  const a = await crearPerfil();
  const b = await crearPerfil();
  for (const [id, pauta] of [[a, 'Ruido en el aula'], [b, 'Anticipar el cambio']] as const) {
    await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
    await admin.query(`INSERT INTO classroom_guidelines (institution_id,student_id,subject,guidance,authorized)
      SELECT institution_id,id,'Arte',$2,true FROM students WHERE id=$1`, [id, pauta]);
  }
  const body = { consulta: '¿Qué pauta de aula puedo probar?' };
  const token = docente.token;
  const preguntar = (id: string, estado = 200) => api.enviar('POST', chat, estado, { token, path: { id }, body });
  const externo = t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar');
  const inicio = diferida<void>();
  const fin = diferida<{ ajuste: string }>();
  const motor = t.mock.method(app.get(MotorPedagogicoLocal), 'analizar');
  motor.mock.mockImplementationOnce(() => { inicio.resolve(); return fin.promise; });
  const primera = preguntar(a);
  await Promise.race([inicio.promise, primera.then(() => assert.fail('No se invocó el motor'))]);
  const segunda = await preguntar(b);
  fin.resolve({ ajuste: 'ESPACIO_TRANQUILO' });
  z.object({ student_id: z.literal(a), respuesta: z.string().regex(/ruido/) }).parse(await primera);
  z.object({ student_id: z.literal(b), respuesta: z.string().regex(/cambio/) }).parse(segunda);
  assert.ok(!JSON.stringify(segunda).includes(a) && !JSON.stringify(segunda).includes('ruido'));
  assert.deepEqual(motor.mock.calls.map(c => c.arguments[0]), ['AMBIENTE', 'TRANSICIONES']);
  assert.equal(externo.mock.callCount(), 0);
  await api.enviar('POST', chat, 400, { token, path: { id: a }, body: { ...body, student_id: b } });
  await api.enviar('POST', chat, 401, { path: { id: a }, body });
  await api.enviar('POST', chat, 403, { token: dece.token, path: { id: a }, body });
  await decidir(b, docente, 'INTERVENCION', 'RETIRAR');
  await preguntar(b, 403);
  const fuera = await aprovisionar('DOCENTE');
  await decidir(a, fuera, 'INTERVENCION', 'ACEPTAR');
  const denegado = error.parse(await api.enviar('POST', chat, 403, { token: fuera.token, path: { id: a }, body }));
  assert.equal(denegado.code, 'ACCESO_DENEGADO');
  assert.equal(denegado.message, error.parse(await preguntar(randomUUID(), 403)).message);
  assert.equal(motor.mock.callCount(), 2);
  const inicioRetiro = diferida<void>();
  const liberar = diferida<{ ajuste: string }>();
  motor.mock.mockImplementation(() => { inicioRetiro.resolve(); return liberar.promise; });
  const tardia = preguntar(a, 403);
  await Promise.race([inicioRetiro.promise, tardia.then(() => assert.fail('Falta la consulta pendiente'))]);
  await decidir(a, docente, 'INTERVENCION', 'RETIRAR');
  liberar.resolve({ ajuste: 'ESPACIO_TRANQUILO' });
  error.parse(await tardia);
});

void test('OH-40 G3 | solo DECE y expediente autorizado, grados 1–3 editables y salida no clínica', async t => {
  const id = await contextoAutorizado();
  const expedienteId = await expediente(id);
  const path = { id };
  const token = dece.token;
  const pedir = (grado: number, estado = 200) => api.enviar('POST', diac, estado, {
    token, path, body: { grado, expedienteId },
  });
  const motor = t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar');
  const body = { grado: 2, expedienteId };
  await api.enviar('POST', diac, 401, { path, body });
  for (const actor of [representante, docente]) await api.enviar('POST', diac, 403, { path, token: actor.token, body });
  await api.enviar('POST', diac, 404, { path, token, body: { grado: 1, expedienteId: await expediente(await crearPerfil()) } });
  for (const grado of [0, 1.5, 4]) await pedir(grado, 400);
  await api.enviar('POST', diac, 400, { path, token, body: { ...body, aprobado: true } });
  assert.equal(motor.mock.callCount(), 0);
  const objetivos = new Set<string>();
  for (const grado of [1, 2, 3]) {
    const resultado = await pedir(grado);
    const { campos } = z.object({
      expedienteId: z.literal(expedienteId), grado: z.literal(grado), editable: z.literal(true), aprobado: z.literal(false),
      estado: z.literal('PENDIENTE_VALIDACION_HUMANA'), requiereValidacionHumana: z.literal(true),
      exportable: z.literal(false), campos: z.object({ objetivo: z.string(), apoyo: z.string() }),
    }).parse(resultado);
    objetivos.add(campos.objetivo);
    assert.ok(campos.apoyo.includes('ruido'));
    for (const dato of [id, 'Contenido reservado', 'LLANTO']) assert.ok(!JSON.stringify(resultado).includes(dato));
  }
  assert.equal(objetivos.size, 3);
  assert.deepEqual(motor.mock.calls.map(c => c.arguments[0]), ['AMBIENTE', 'AMBIENTE', 'AMBIENTE']);
  motor.mock.mockImplementation(() => Promise.resolve({ ajuste: 'ESPACIO_TRANQUILO', diagnostico: 'clínico' }));
  await pedir(1, 502);
  await consentir(id, 'RETIRAR');
  await pedir(1, 403);
  assert.equal(motor.mock.callCount(), 4);
});

void test('OH-19 | expediente sin notas clínicas y validación humana de DIAC con versiones por expediente', async t => {
  const id = await contextoAutorizado();
  const path = { id };
  const sesion = { path, token: dece.token };
  const expedienteId = await expediente(id);
  const consulta = { expedienteId, grado: 2 };
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  await api.enviar('GET', expedientes, 401, { path });
  await api.enviar('GET', expedientes, 403, { token: docente.token, path });
  assert.deepEqual(await api.enviar('GET', expedientes, 200, sesion), { expedientes: [{ expedienteId }] });
  const borrador = await api.enviar('POST', diac, 200, { ...sesion, body: consulta });
  const { campos } = z.object({ expedienteId: z.literal(expedienteId), campos: camposDiac }).parse(borrador);
  campos.apoyo = 'Revisar con el equipo al final de la actividad.';
  const body = { ...consulta, campos, aprobado: true };
  const validar = (estado: number, datos: unknown = body) =>
    api.enviar('POST', validarDiac, estado, { ...sesion, body: datos });
  const aprobacion = z.strictObject({
    expedienteId: z.uuidv4(), grado: z.literal(2), campos: camposDiac,
    estado: z.literal('VALIDADO_DECE'), version: z.int().positive(), validadoEn: z.iso.datetime(),
  });
  const motor = t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar');
  const logs = (['info', 'warn', 'error'] as const).map(m => t.mock.method(console, m));
  await api.enviar('POST', validarDiac, 401, { path, body });
  for (const token of [docente.token, representante.token]) {
    await api.enviar('POST', validarDiac, 403, { token, path, body });
  }
  await api.enviar('POST', validarDiac, 403, { token: docente.token, path, body: {} });
  for (const invalido of [{ ...body, aprobado: false }, { ...body, version: 7 }, { ...body, grado: 4 },
    { ...body, campos: { ...campos, adjunto: 'dato privado' } }]) {
    const respuesta = error.parse(await validar(400, invalido));
    assert.equal(respuesta.code, 'ENTRADA_INVALIDA');
    assert.ok(!JSON.stringify(respuesta).includes(campos.apoyo));
  }
  await validar(404, { ...body, expedienteId: await expediente(await crearPerfil()) });
  const versiones = (await Promise.all([validar(201), validar(201)])).map(r => aprobacion.parse(r));
  assert.deepEqual(versiones.map(r => r.version).sort(), [1, 2]);
  for (const r of versiones) {
    assert.equal(r.expedienteId, expedienteId);
    assert.deepEqual(r.campos, campos);
  }
  const otro = await expediente(id);
  const independiente = aprobacion.parse(await validar(201, { ...body, expedienteId: otro }));
  assert.equal(independiente.expedienteId, otro);
  assert.equal(independiente.version, 1);
  await consentir(id, 'RETIRAR');
  await validar(403);
  await decidir(id, dece, 'HISTORIAL', 'RETIRAR');
  await api.enviar('GET', expedientes, 403, sesion);
  assert.equal(motor.mock.callCount(), 0);
  for (const log of logs) assert.ok(!JSON.stringify(log.mock.calls.map(c => c.arguments)).includes(campos.apoyo));
});

void test('OH-40 G4 | motor local indisponible sin segundo intento, tres toques y cierre único', async t => {
  const id = await contextoAutorizado();
  const path = { id };
  const token = docente.token;
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  const microfono = t.mock.method(app.get<VozLocalPort>(VOZ_LOCAL), 'reconocer');
  const respaldo = t.mock.method(app.get(MotorPedagogicoLocal), 'analizar');
  const motor = t.mock.method(app.get<MotorAnalisisIAPort>(MOTOR_ANALISIS), 'analizar',
    () => Promise.reject(new ErrorDominio('indisponible')));
  const resultado = await api.enviar('POST', diac, 503, { token: dece.token, path,
    body: { expedienteId: await expediente(id), grado: 3 } });
  assert.equal(error.parse(resultado).code, 'ANALISIS_NO_DISPONIBLE');
  assert.equal(motor.mock.callCount(), 1);
  assert.equal(respaldo.mock.callCount(), 0);
  const antes = await api.enviar('GET', '/catalogo', 200);
  assert.deepEqual(await api.enviar('GET', catalogo, 200, { token, path }), antes);
  const headers = { 'Idempotency-Key': randomUUID() };
  const body = { ...observado, efectividad: 'NO' };
  const cerrar = () => api.enviar('PUT', toques, 200, { token, path, headers, body });
  const [primero, segundo] = await Promise.all([cerrar(), cerrar()]);
  assert.deepEqual(primero, segundo);
  const { episodio } = z.object({ episodio: z.object({
    id: z.uuid(), cerradoEn: z.iso.datetime(), tecnica: z.literal('CIRCULO'), efectividad: z.literal('NO'),
  }) }).parse(primero);
  const reenvio = await api.enviar('POST', '/crisis', 201, { token, headers, body: abc(id) });
  z.object({ episodioId: z.literal(episodio.id) }).parse(reenvio);
  await api.enviar('PUT', toques, 400, { token, path, body });
  await api.enviar('PUT', toques, 409, { token, path, headers, body: { ...body, antecedente: 'OTRO' } });
  await api.enviar('PUT', toques, 409, { token, path, headers, body: { ...body, efectividad: 'SI' } });
  await api.enviar('PUT', toques, 400, { token, path, headers, body: { ...body, audio: 'rechazar' } });
  const orden = await api.enviar('GET', catalogo, 200, { token, path });
  const tecnicas = z.object({ recursos: z.array(z.object({ tecnica: z.string() })) });
  assert.deepEqual(tecnicas.parse(orden).recursos.map(r => r.tecnica), ['HORIZONTE', 'CIRCULO']);
  assert.deepEqual(await api.enviar('GET', reporte, 200, { token: dece.token, path }),
    { total: 4, si: 0, parcial: 0, no: 1, sinValoracion: 3 });
  const filas = await admin.query(`SELECT antecedente,conducta,consecuencia,efectividad FROM registros_crisis_abc
    WHERE perfil_id=$1 AND autor_id=$2 AND cerrado_en IS NOT NULL`, [id, docente.id]);
  assert.deepEqual(filas.rows, [body]);
  // Retomar también un intento que llegó a registrarse antes de perder la respuesta.
  const reintento = { 'Idempotency-Key': randomUUID() };
  const inicio = await api.enviar('POST', '/crisis', 201, { token, body: abc(id), headers: reintento });
  const abierto = z.object({ episodioId: z.uuid() }).parse(inicio);
  const final = await api.enviar('PUT', toques, 200, { token, path, body: observado, headers: reintento });
  z.object({ episodio: z.object({ id: z.literal(abierto.episodioId), efectividad: z.null() }) }).parse(final);
  await api.enviar('PUT', toques, 401, { path, headers, body });
  await decidir(id, docente, 'INTERVENCION', 'RETIRAR');
  await api.enviar('PUT', toques, 403, { token, path, headers, body });
  assert.deepEqual(await api.enviar('GET', '/catalogo', 200), antes);
  assert.equal(microfono.mock.callCount(), 0);
  assert.equal(motor.mock.callCount(), 1);
});

void test('OH-45 CA-01 | semillas idempotentes de 2 instituciones y flujo ABC determinista sin Gemini', async t => {
  const dbSemilla = await postgres();
  t.after(() => dbSemilla.stop());
  await migrar(dbSemilla.url, dbSemilla.rol);
  await sembrarDemo(dbSemilla.url);
  await sembrarDemo(dbSemilla.url);

  const check = new Pool({ connectionString: dbSemilla.url });
  t.after(() => check.end());
  const [instA, instB] = SEMILLAS_DEMO;
  for (const [tabla, total] of [
    ['institutions', 2], ['courses', 4], ['users', 10], ['teacher_assignments', 2],
    ['students', 4], ['clinical_records', 4], ['classroom_guidelines', 4], ['consentimientos_lopdp', 16],
  ] as const) {
    const { rows } = await check.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${tabla}`);
    assert.equal(rows[0]?.n, total, `Conteo idempotente inesperado en ${tabla}`);
  }

  // Arrancar en modo local (Gemini desconectado / deshabilitado) sobre la base sembrada.
  const prevDb = process.env.DATABASE_URL;
  const prevInst = process.env.OHANA_INSTITUTION_ID;
  const prevProv = process.env.IA_PROVIDER;
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.DATABASE_URL = dbSemilla.appUrl;
  process.env.OHANA_INSTITUTION_ID = instA.id;
  process.env.IA_PROVIDER = 'local';
  delete process.env.GEMINI_API_KEY;
  const appLocal = await iniciar(0);
  t.after(async () => {
    await appLocal.close();
    if (prevDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = prevDb;
    if (prevInst === undefined) delete process.env.OHANA_INSTITUTION_ID; else process.env.OHANA_INSTITUTION_ID = prevInst;
    if (prevProv === undefined) delete process.env.IA_PROVIDER; else process.env.IA_PROVIDER = prevProv;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevKey;
  });
  const clienteA = new ClienteContrato(await appLocal.getUrl(), api.spec);
  const sesionRepA = cuenta.parse(await clienteA.enviar('POST', '/auth/institucional', 200, {
    body: { correo: instA.representante.correo, clave: CLAVE_SEMILLA_DEMO },
  }));
  const sesionDeceA = cuenta.parse(await clienteA.enviar('POST', '/auth/institucional', 200, {
    body: { correo: instA.dece.correo, clave: CLAVE_SEMILLA_DEMO },
  }));

  // Repetir crisis con las mismas entradas devuelve exactamente la misma alternativa local y persiste ABC.
  const estId = instA.estudiantes[0].id;
  const salida = z.object({ episodioId: z.uuid(), tecnica: z.string(), video: z.string(), guia: z.string() });
  const r1 = salida.parse(await clienteA.enviar('POST', '/crisis', 201, { token: sesionRepA.token, body: abc(estId) }));
  const r2 = salida.parse(await clienteA.enviar('POST', '/crisis', 201, { token: sesionRepA.token, body: abc(estId) }));
  assert.equal(r1.tecnica, r2.tecnica);
  assert.equal(r1.video, r2.video);
  assert.equal(r1.guia, r2.guia);
  assert.notEqual(r1.episodioId, r2.episodioId);
  const hist = z.object({ episodios: z.array(z.object({ id: z.uuid() })) }).parse(
    await clienteA.enviar('GET', historial, 200, { path: { id: estId }, token: sesionDeceA.token }),
  );
  assert.ok(hist.episodios.some(e => e.id === r1.episodioId));
  assert.ok(hist.episodios.some(e => e.id === r2.episodioId));
  // Asegurar que la segunda institución sembrada también existe y está aislada.
  const docsInstB = await check.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM students WHERE institution_id=$1', [instB.id],
  );
  assert.equal(docsInstB.rows[0]?.n, 2);
});

void test('OH-45 CA-02 | audit_logs registra accesos autorizados y rechazados (401/403) sin contenido sensible', async () => {
  const id = await crearPerfil();
  const notaPrivada = 'Nota clínica confidencial OH-45 CA-02';
  await admin.query(
    `INSERT INTO clinical_records (institution_id, student_id, notes)
     SELECT institution_id, id, $2 FROM students WHERE id=$1`,
    [id, notaPrivada],
  );
  // Acceso autorizado.
  await api.enviar('GET', historial, 200, { path: { id }, token: representante.token });
  // Accesos rechazados (401 y 403).
  const err401 = error.parse(await api.enviar('GET', historial, 401, { path: { id } }));
  const err403 = error.parse(await api.enviar('GET', historial, 403, { path: { id }, token: otra.token }));

  // Solo DECE_INCLUSION puede consultar /auditoria.
  await api.enviar('GET', '/auditoria', 403, { token: representante.token });
  await api.enviar('GET', '/auditoria', 403, { token: docente.token });

  const auditoriaSchema = z.object({
    registros: z.array(z.strictObject({
      id: z.uuid(),
      fecha: z.iso.datetime(),
      accion: z.string(),
      resultado: z.string(),
      referenciaAuditoria: z.uuid(),
      actorId: z.uuid().nullable(),
      rol: z.string().nullable(),
    })),
    limite: z.int(),
    desde: z.int(),
  });
  const filtro401 = auditoriaSchema.parse(await api.enviar('GET', '/auditoria', 200, {
    token: dece.token, query: { referencia: err401.traceId },
  }));
  assert.equal(filtro401.registros.length, 1);
  assert.equal(filtro401.registros[0]?.accion, 'ACCESO_HISTORIAL');
  assert.equal(filtro401.registros[0]?.resultado, 'RECHAZADO_401');
  assert.equal(filtro401.registros[0]?.referenciaAuditoria, err401.traceId);
  assert.equal(filtro401.registros[0]?.actorId, null);

  const filtro403 = auditoriaSchema.parse(await api.enviar('GET', '/auditoria', 200, {
    token: dece.token, query: { referencia: err403.traceId },
  }));
  assert.equal(filtro403.registros.length, 1);
  assert.equal(filtro403.registros[0]?.accion, 'ACCESO_HISTORIAL');
  assert.equal(filtro403.registros[0]?.resultado, 'RECHAZADO_403');
  assert.equal(filtro403.registros[0]?.referenciaAuditoria, err403.traceId);
  assert.equal(filtro403.registros[0]?.actorId, otra.id);

  const todos = auditoriaSchema.parse(await api.enviar('GET', '/auditoria', 200, {
    token: dece.token, query: { limite: '50', desde: '0' },
  }));
  assert.ok(todos.registros.some(r => r.accion === 'ACCESO_HISTORIAL' && r.resultado === 'PERMITIDO'));
  // Cero PII, audio, documentos ni notas clínicas en audit_logs.
  const serializado = JSON.stringify(todos.registros);
  for (const secreto of [notaPrivada, 'Sol', 'LLANTO', 'PAUSA', 'RUIDO', 'audio', 'objectKey']) {
    assert.ok(!serializado.includes(secreto), `audit_logs filtró: ${secreto}`);
  }
});

void test('OH-45 CA-03 | supresión ARCO elimina perfil y referencias (PG + MinIO) manteniendo intactos perfiles de control', async t => {
  // Segunda institución para verificar aislamiento del perfil de control interinstitucional.
  const instB = randomUUID();
  const cursoB = randomUUID();
  await admin.query("INSERT INTO institutions (id,name) VALUES ($1,'Institución Control ARCO B')", [instB]);
  await admin.query(`INSERT INTO courses (institution_id,id,name,age_segment,intake)
    VALUES ($1,$2,'Inicial Control B','INFANTIL',true)`, [instB, cursoB]);
  const previaInst = process.env.OHANA_INSTITUTION_ID;
  process.env.OHANA_INSTITUTION_ID = instB;
  const appB = await iniciar(0);
  if (previaInst === undefined) delete process.env.OHANA_INSTITUTION_ID; else process.env.OHANA_INSTITUTION_ID = previaInst;
  t.after(() => appB.close());
  const apiB = new ClienteContrato(await appB.getUrl(), api.spec);
  const repB = await aprovisionar('REPRESENTANTE', apiB);
  const perfilControlB = z.object({ perfil: z.object({ id: z.uuidv4() }) }).parse(
    await apiB.enviar('POST', '/ninos', 201, { token: repB.token, body: { alias: 'Control B', edad: 6, consentimiento: aceptacion } }),
  ).perfil.id;
  await apiB.enviar('POST', '/crisis', 201, { token: repB.token, body: abc(perfilControlB) });

  // Perfil objetivo y perfil de control en la institución A.
  const objetivo = await crearPerfil();
  const controlA = await crearPerfil();
  await decidir(objetivo, docente, 'INTERVENCION', 'ACEPTAR');
  await decidir(objetivo, dece, 'HISTORIAL', 'ACEPTAR');
  await consentir(objetivo);
  await decidir(controlA, dece, 'HISTORIAL', 'ACEPTAR');
  const expObj = await expediente(objetivo);
  await expediente(controlA);
  await admin.query(`INSERT INTO classroom_guidelines (institution_id, student_id, subject, guidance, authorized)
    SELECT institution_id, id, 'Arte', 'Pauta objetivo', true FROM students WHERE id=$1`, [objetivo]);
  await admin.query(`INSERT INTO classroom_guidelines (institution_id, student_id, subject, guidance, authorized)
    SELECT institution_id, id, 'Arte', 'Pauta control A', true FROM students WHERE id=$1`, [controlA]);
  await api.enviar('POST', '/crisis', 201, { token: representante.token, body: abc(objetivo) });
  await api.enviar('POST', '/crisis', 201, { token: representante.token, body: abc(controlA) });
  await api.enviar('POST', observaciones, 201, {
    path: { id: objetivo }, token: docente.token, body: { texto: 'Observación objetivo ARCO' },
  });
  await api.enviar('POST', observaciones, 201, {
    path: { id: controlA }, token: dece.token, body: { texto: 'Observación control A' },
  });
  await api.enviar('POST', validarDiac, 201, {
    path: { id: objetivo }, token: dece.token,
    body: {
      expedienteId: expObj, grado: 2, aprobado: true,
      campos: { objetivo: 'Obj', estrategia: 'Est', evaluacion: 'Eva', apoyo: 'Apo' },
    },
  });
  const pdf = Buffer.from('%PDF-1.4\n%arco-test\n%%EOF\n', 'ascii');
  const docObj = z.object({ documento: z.object({ id: z.uuidv4() }) }).parse(
    await api.enviar('POST', '/documentos', 201, {
      token: dece.token,
      body: { studentId: objetivo, contentType: 'application/pdf', contenidoBase64: pdf.toString('base64') },
    }),
  ).documento.id;
  const docControlA = z.object({ documento: z.object({ id: z.uuidv4() }) }).parse(
    await api.enviar('POST', '/documentos', 201, {
      token: dece.token,
      body: { studentId: controlA, contentType: 'application/pdf', contenidoBase64: pdf.toString('base64') },
    }),
  ).documento.id;
  const keyObj = (await admin.query<{ object_key: string }>(
    'SELECT object_key FROM private_documents WHERE id=$1', [docObj],
  )).rows[0]!.object_key;
  const keyControlA = (await admin.query<{ object_key: string }>(
    'SELECT object_key FROM private_documents WHERE id=$1', [docControlA],
  )).rows[0]!.object_key;

  // Actores no autorizados no pueden suprimir el perfil objetivo.
  const bodyArco = { confirmacion: 'SUPRIMIR' };
  const rutaArco = '/ninos/{id}/supresion-arco';
  await api.enviar('POST', rutaArco, 401, { path: { id: objetivo }, body: bodyArco });
  for (const noTitular of [docente, dece, otra]) {
    await api.enviar('POST', rutaArco, 403, { token: noTitular.token, path: { id: objetivo }, body: bodyArco });
  }
  await apiB.enviar('POST', rutaArco, 403, { token: repB.token, path: { id: objetivo }, body: bodyArco });
  // Retirar REGISTRO_ABC antes de la supresión no impide que el titular ejerza su derecho ARCO.
  await api.enviar('POST', '/consentimientos', 201, {
    token: representante.token,
    body: { perfilId: objetivo, destinatarioId: representante.id, finalidad: 'REGISTRO_ABC', decision: 'RETIRAR', version },
  });

  // Ejecutar supresión ARCO autorizada.
  const resArco = z.object({
    suprimido: z.literal(true),
    referenciaAuditoria: z.uuid(),
    eliminados: z.object({
      diacValidaciones: z.literal(1),
      expedientesClinicos: z.literal(1),
      pautasAula: z.literal(1),
      observacionesAula: z.literal(1),
      episodiosAbc: z.literal(1),
      documentos: z.literal(1),
      consentimientos: z.int().positive(),
      perfiles: z.literal(1),
      objetosMinio: z.literal(1),
    }),
  }).parse(await api.enviar('POST', rutaArco, 200, {
    token: representante.token, path: { id: objetivo }, body: bodyArco,
  }));

  // Verificar eliminación total en PostgreSQL y MinIO para el perfil objetivo.
  for (const [tabla, col] of [
    ['students', 'id'], ['clinical_records', 'student_id'], ['classroom_guidelines', 'student_id'],
    ['observaciones_aula', 'nino_id'], ['diac_validaciones', 'nino_id'],
    ['registros_crisis_abc', 'perfil_id'], ['private_documents', 'student_id'],
    ['consentimientos_lopdp', 'perfil_id'],
  ] as const) {
    assert.equal((await admin.query(`SELECT 1 FROM ${tabla} WHERE ${col}=$1`, [objetivo])).rowCount, 0, tabla);
  }
  assert.equal(objetosMinio.has(`ohana-private-docs/${keyObj}`), false);

  // Verificar auditoría de supresión sin contenido sensible.
  const aud = z.object({ registros: z.array(z.object({ accion: z.string(), resultado: z.string() })) }).parse(
    await api.enviar('GET', '/auditoria', 200, {
      token: dece.token, query: { referencia: resArco.referenciaAuditoria },
    }),
  );
  assert.deepEqual(aud.registros, [{ accion: 'SUPRESION_ARCO', resultado: 'COMPLETADO' }]);

  // Verificar que el perfil de control en A y el perfil de control en B permanecen 100 % intactos.
  assert.equal((await admin.query('SELECT 1 FROM students WHERE id=$1', [controlA])).rowCount, 1);
  assert.equal((await admin.query('SELECT 1 FROM clinical_records WHERE student_id=$1', [controlA])).rowCount, 1);
  assert.equal((await admin.query('SELECT 1 FROM observaciones_aula WHERE nino_id=$1', [controlA])).rowCount, 1);
  assert.equal((await admin.query('SELECT 1 FROM registros_crisis_abc WHERE perfil_id=$1', [controlA])).rowCount, 1);
  assert.equal((await admin.query('SELECT 1 FROM private_documents WHERE id=$1', [docControlA])).rowCount, 1);
  assert.equal(objetosMinio.has(`ohana-private-docs/${keyControlA}`), true);
  await api.enviar('GET', historial, 200, { path: { id: controlA }, token: representante.token });
  assert.equal((await admin.query('SELECT 1 FROM students WHERE id=$1', [perfilControlB])).rowCount, 1);
  assert.equal((await admin.query('SELECT 1 FROM registros_crisis_abc WHERE perfil_id=$1', [perfilControlB])).rowCount, 1);
  await apiB.enviar('GET', historial, 200, { path: { id: perfilControlB }, token: repB.token });

  // Si MinIO falla en DELETE durante la supresión ARCO, no se pierde el objectKey:
  // se encola en pending_document_uploads, se registra advertencia con objectKey y se audita PARCIAL.
  const objetivoFalloMinio = await crearPerfil();
  await decidir(objetivoFalloMinio, dece, 'HISTORIAL', 'ACEPTAR');
  const docFallo = z.object({ documento: z.object({ id: z.uuidv4() }) }).parse(
    await api.enviar('POST', '/documentos', 201, {
      token: dece.token,
      body: { studentId: objetivoFalloMinio, contentType: 'application/pdf', contenidoBase64: pdf.toString('base64') },
    }),
  ).documento.id;
  const keyFallo = (await admin.query<{ object_key: string }>(
    'SELECT object_key FROM private_documents WHERE id=$1', [docFallo],
  )).rows[0]!.object_key;
  const rutaMinioFallo = `ohana-private-docs/${keyFallo}`;
  fallarDeleteKeys.add(rutaMinioFallo);
  const warnArco = t.mock.method(console, 'warn', () => undefined);
  try {
    const resParcial = z.object({
      suprimido: z.literal(true),
      referenciaAuditoria: z.uuid(),
      eliminados: z.object({ documentos: z.literal(1), objetosMinio: z.literal(0), perfiles: z.literal(1) }),
    }).parse(await api.enviar('POST', rutaArco, 200, {
      token: representante.token, path: { id: objetivoFalloMinio }, body: bodyArco,
    }));
    const audParcial = z.object({ registros: z.array(z.object({ accion: z.string(), resultado: z.string() })) }).parse(
      await api.enviar('GET', '/auditoria', 200, {
        token: dece.token, query: { referencia: resParcial.referenciaAuditoria },
      }),
    );
    assert.deepEqual(audParcial.registros, [{ accion: 'SUPRESION_ARCO', resultado: 'PARCIAL' }]);
    assert.equal(
      (await admin.query('SELECT 1 FROM pending_document_uploads WHERE object_key=$1', [keyFallo])).rowCount,
      1,
    );
    assert.ok(warnArco.mock.calls.some(c => {
      const arg = c.arguments[0] as Record<string, unknown> | undefined;
      return arg?.evento === 'ARCO_MINIO_LIMPIEZA_PENDIENTE' && arg?.objectKey === keyFallo;
    }));
    assert.equal(objetosMinio.has(rutaMinioFallo), true);
  } finally {
    fallarDeleteKeys.delete(rutaMinioFallo);
    warnArco.mock.restore();
  }
  // Al restablecer MinIO y vencer la reserva, una nueva carga autorizada limpia el objeto huérfano.
  await admin.query(
    "UPDATE pending_document_uploads SET created_at=now()-interval '16 minutes' WHERE object_key=$1",
    [keyFallo],
  );
  await api.enviar('POST', '/documentos', 201, {
    token: dece.token,
    body: { studentId: controlA, contentType: 'application/pdf', contenidoBase64: pdf.toString('base64') },
  });
  assert.equal(objetosMinio.has(rutaMinioFallo), false);
  assert.equal(
    (await admin.query('SELECT 1 FROM pending_document_uploads WHERE object_key=$1', [keyFallo])).rowCount,
    0,
  );
});

void test('OH-31 CA-03 | revisión LOPDP 2 instituciones × 3 roles: permisos, retiro, supresión/auditoría y errores uniformes', async t => {
  const instB = randomUUID();
  const cursoB = randomUUID();
  await admin.query("INSERT INTO institutions (id,name) VALUES ($1,'Institución LOPDP B')", [instB]);
  await admin.query(`INSERT INTO courses (institution_id,id,name,age_segment,intake)
    VALUES ($1,$2,'Inicial LOPDP B','INFANTIL',true)`, [instB, cursoB]);

  const previaInst = process.env.OHANA_INSTITUTION_ID;
  process.env.OHANA_INSTITUTION_ID = instB;
  const appB = await iniciar(0);
  if (previaInst === undefined) delete process.env.OHANA_INSTITUTION_ID;
  else process.env.OHANA_INSTITUTION_ID = previaInst;
  t.after(() => appB.close());
  const apiB = new ClienteContrato(await appB.getUrl(), api.spec);

  const registrarCorreo = async (rol: 'REPRESENTANTE' | 'DOCENTE' | 'DECE_INCLUSION', cliente: ClienteContrato) => {
    const correo = `lopdp-${rol.toLowerCase()}-${randomUUID()}@example.test`;
    const clave = randomUUID();
    const alta = await cliente.enviar('POST', '/auth/registro', 201, { body: { correo, clave, rol: 'FAMILIA' } });
    const { id } = z.object({ id: z.uuid() }).parse(alta);
    await admin.query('UPDATE users SET role=$1 WHERE id=$2', [rol, id]);
    const res = await cliente.enviar('POST', '/auth/institucional', 200, { body: { correo, clave } });
    return { ...cuenta.extend({ id: z.literal(id), rol: z.literal(rol) }).parse(res), correo };
  };

  // 2 instituciones × 3 roles (FAMILIA/REPRESENTANTE, DOCENTE, DECE_INCLUSION)
  const famA = await registrarCorreo('REPRESENTANTE', api);
  const docA = await registrarCorreo('DOCENTE', api);
  const deceA = await registrarCorreo('DECE_INCLUSION', api);
  const famB = await registrarCorreo('REPRESENTANTE', apiB);
  const docB = await registrarCorreo('DOCENTE', apiB);
  const deceB = await registrarCorreo('DECE_INCLUSION', apiB);

  await admin.query(`INSERT INTO teacher_assignments (institution_id,teacher_id,course_id,subject)
    SELECT institution_id,$1,id,'Arte' FROM courses WHERE intake AND institution_id=$2`,
  [docA.id, '00000000-0000-4000-8000-000000000001']);
  await admin.query(`INSERT INTO teacher_assignments (institution_id,teacher_id,course_id,subject)
    VALUES ($1,$2,$3,'Arte')`, [instB, docB.id, cursoB]);

  const aliasA = 'Nube Sintetica A';
  const aliasB = 'Brisa Sintetica B';
  const notaA = 'Nota clinica sintetica secreta A';
  const notaB = 'Nota clinica sintetica secreta B';
  const pdfMinimo = Buffer.from('%PDF-1.4\n%ohana-lopdp-sintetico\n%%EOF\n', 'ascii');
  const csvMinimo = Buffer.from('claveExterna,alias,edad,cursoNombre\nLOPDP-1,Hoja,5,Ingreso v1\n', 'utf8');

  const altaA = await api.enviar('POST', '/ninos', 201, {
    token: famA.token, body: { alias: aliasA, edad: 5, consentimiento: aceptacion },
  });
  const perfilA = z.object({ perfil: z.object({ id: z.uuidv4() }) }).parse(altaA).perfil.id;
  const altaB = await apiB.enviar('POST', '/ninos', 201, {
    token: famB.token, body: { alias: aliasB, edad: 6, consentimiento: aceptacion },
  });
  const perfilB = z.object({ perfil: z.object({ id: z.uuidv4() }) }).parse(altaB).perfil.id;

  const expA = (await admin.query<{ id: string }>(
    `INSERT INTO clinical_records (institution_id,student_id,notes)
     SELECT institution_id,id,$2 FROM students WHERE id=$1 RETURNING id`, [perfilA, notaA],
  )).rows[0]!.id;
  await admin.query(
    `INSERT INTO clinical_records (institution_id,student_id,notes)
     SELECT institution_id,id,$2 FROM students WHERE id=$1`, [perfilB, notaB],
  );

  // Delegaciones explícitas en A.
  await decidir(perfilA, docA, 'INTERVENCION', 'ACEPTAR', famA);
  await decidir(perfilA, deceA, 'HISTORIAL', 'ACEPTAR', famA);
  await api.enviar('POST', permisoLocal, 201, {
    path: { id: perfilA }, token: famA.token,
    body: { destinatarioId: deceA.id, version: '1.0.0', decision: 'ACEPTAR' },
  });
  for (let i = 0; i < 3; i++) {
    await api.enviar('POST', '/crisis', 201, { token: famA.token, body: abc(perfilA) });
  }
  await api.enviar('POST', observaciones, 201, {
    path: { id: perfilA }, token: docA.token, body: { texto: 'Observación de aula sintética.' },
  });
  const docSubido = z.object({ documento: z.object({ id: z.uuidv4() }) }).parse(
    await api.enviar('POST', '/documentos', 201, {
      token: deceA.token,
      body: { studentId: perfilA, contentType: 'application/pdf', contenidoBase64: pdfMinimo.toString('base64') },
    }),
  ).documento.id;

  const infoCalls = t.mock.method(console, 'info', () => undefined);
  const warnCalls = t.mock.method(console, 'warn', () => undefined);
  const errorCalls = t.mock.method(console, 'error', () => undefined);
  const pathA = { id: perfilA };
  const pathB = { id: perfilB };
  const cuerpoDiac = { expedienteId: expA, grado: 2 };
  const respuestasTexto: string[] = [];
  const guardar = (dato: unknown) => {
    respuestasTexto.push(JSON.stringify(dato));
    return dato;
  };

  // Permisos propios de los 3 roles en A y bloqueo cruzado contra B y contra roles ajenos.
  // El alias propio de famA en GET /ninos/{id} es esperado; notas clínicas, correos y SQL nunca deben aparecer.
  const fichaTitular = JSON.stringify(await api.enviar('GET', '/ninos/{id}', 200, { path: pathA, token: famA.token }));
  assert.ok(fichaTitular.includes(aliasA));
  for (const secretoTitular of [aliasB, notaA, notaB, famA.correo, docA.correo, deceA.correo, famB.correo, docB.correo, deceB.correo, 'SELECT ', 'pg_', '42501', '23505']) {
    assert.ok(!fichaTitular.includes(secretoTitular), `Filtración detectada en ficha titular (${secretoTitular})`);
  }
  guardar(await api.enviar('GET', historial, 200, { path: pathA, token: famA.token }));
  guardar(await api.enviar('GET', '/consentimientos', 200, { token: famA.token, query: { perfilId: perfilA } }));
  for (const ruta of ['/cursos', '/documentos']) {
    guardar(await api.enviar('GET', ruta, 403, { token: famA.token }));
    guardar(await api.enviar('GET', ruta, 403, { token: docA.token }));
  }
  guardar(await api.enviar('GET', expedientes, 403, { path: pathA, token: famA.token }));
  guardar(await api.enviar('POST', diac, 403, { path: pathA, token: famA.token, body: cuerpoDiac }));
  guardar(await api.enviar('POST', '/importaciones/estudiantes/vista-previa', 403, {
    token: famA.token, body: { formato: 'CSV', contenidoBase64: csvMinimo.toString('base64') },
  }));

  guardar(await api.enviar('GET', pautas, 200, { path: pathA, token: docA.token }));
  guardar(await api.enviar('GET', observaciones, 200, { path: pathA, token: docA.token }));
  guardar(await api.enviar('POST', chat, 200, { path: pathA, token: docA.token, body: { consulta: 'Mucho ruido en aula' } }));
  const estudiantesDocA = JSON.stringify(await api.enviar('GET', '/docentes/me/estudiantes', 200, { token: docA.token }));
  assert.ok(estudiantesDocA.includes(aliasA));
  for (const secretoDoc of [aliasB, notaA, notaB, famA.correo, docA.correo, deceA.correo, famB.correo, docB.correo, deceB.correo, 'SELECT ', 'pg_', '42501', '23505']) {
    assert.ok(!estudiantesDocA.includes(secretoDoc), `Filtración detectada en estudiantes docente (${secretoDoc})`);
  }
  for (const ruta of [historial, reporte, expedientes]) {
    guardar(await api.enviar('GET', ruta, 403, { path: pathA, token: docA.token }));
  }
  guardar(await api.enviar('POST', diac, 403, { path: pathA, token: docA.token, body: cuerpoDiac }));
  guardar(await api.enviar('POST', '/importaciones/estudiantes/vista-previa', 403, {
    token: docA.token, body: { formato: 'CSV', contenidoBase64: csvMinimo.toString('base64') },
  }));

  guardar(await api.enviar('GET', historial, 200, { path: pathA, token: deceA.token }));
  guardar(await api.enviar('GET', reporte, 200, { path: pathA, token: deceA.token }));
  guardar(await api.enviar('GET', expedientes, 200, { path: pathA, token: deceA.token }));
  guardar(await api.enviar('POST', analisis, 200, { path: pathA, token: deceA.token, body: { ambito: 'AULA' } }));
  const borradorDiac = z.object({ campos: camposDiac }).parse(
    guardar(await api.enviar('POST', diac, 200, { path: pathA, token: deceA.token, body: cuerpoDiac })),
  );
  guardar(await api.enviar('POST', validarDiac, 201, {
    path: pathA, token: deceA.token, body: { ...cuerpoDiac, campos: borradorDiac.campos, aprobado: true },
  }));
  guardar(await api.enviar('POST', '/importaciones/estudiantes/vista-previa', 200, {
    token: deceA.token, body: { formato: 'CSV', contenidoBase64: csvMinimo.toString('base64') },
  }));
  guardar(await api.enviar('POST', '/crisis', 403, { token: deceA.token, body: abc(perfilA) }));
  guardar(await api.enviar('GET', '/ninos/{id}', 403, { path: pathA, token: deceA.token }));
  guardar(await api.enviar('GET', '/consentimientos', 403, { token: deceA.token, query: { perfilId: perfilA } }));
  guardar(await api.enviar('GET', pautas, 403, { path: pathA, token: deceA.token }));

  // Aislamiento cruzado entre instituciones A y B (403 en su instancia, 401 con JWT cruzado en la otra).
  const inexistente = { id: randomUUID() };
  for (const actorA of [famA, docA, deceA]) {
    const denegadoB = error.parse(guardar(await api.enviar('GET', historial, 403, { path: pathB, token: actorA.token })));
    const denegadoInex = error.parse(guardar(await api.enviar('GET', historial, 403, { path: inexistente, token: actorA.token })));
    assert.equal(denegadoB.code, denegadoInex.code);
    assert.equal(denegadoB.message, denegadoInex.message);
    guardar(await apiB.enviar('GET', historial, 401, { path: pathB, token: actorA.token }));
  }
  for (const actorB of [famB, docB, deceB]) {
    guardar(await apiB.enviar('GET', historial, 403, { path: pathA, token: actorB.token }));
    guardar(await api.enviar('GET', historial, 401, { path: pathA, token: actorB.token }));
  }
  guardar(await apiB.enviar('GET', '/documentos/{id}/contenido', 404, { path: { id: docSubido }, token: deceB.token }));

  // Retiro inmediato de consentimiento con el mismo JWT.
  await decidir(perfilA, docA, 'INTERVENCION', 'RETIRAR', famA);
  guardar(await api.enviar('POST', '/crisis', 403, { token: docA.token, body: abc(perfilA) }));
  guardar(await api.enviar('GET', pautas, 403, { path: pathA, token: docA.token }));
  guardar(await api.enviar('GET', observaciones, 403, { path: pathA, token: docA.token }));
  guardar(await api.enviar('POST', chat, 403, { path: pathA, token: docA.token, body: { consulta: 'Pausa' } }));

  await api.enviar('POST', permisoLocal, 201, {
    path: pathA, token: famA.token, body: { destinatarioId: deceA.id, version: '1.0.0', decision: 'RETIRAR' },
  });
  guardar(await api.enviar('POST', analisis, 403, { path: pathA, token: deceA.token, body: { ambito: 'AULA' } }));
  guardar(await api.enviar('POST', diac, 403, { path: pathA, token: deceA.token, body: cuerpoDiac }));
  guardar(await api.enviar('GET', historial, 200, { path: pathA, token: deceA.token }));
  guardar(await api.enviar('GET', reporte, 200, { path: pathA, token: deceA.token }));

  await decidir(perfilA, deceA, 'HISTORIAL', 'RETIRAR', famA);
  guardar(await api.enviar('GET', historial, 403, { path: pathA, token: deceA.token }));
  guardar(await api.enviar('GET', reporte, 403, { path: pathA, token: deceA.token }));
  guardar(await api.enviar('GET', expedientes, 403, { path: pathA, token: deceA.token }));
  guardar(await api.enviar('GET', '/documentos', 403, { token: deceA.token, query: { studentId: perfilA } }));
  guardar(await api.enviar('GET', '/documentos/{id}/contenido', 404, { path: { id: docSubido }, token: deceA.token }));
  const docsGenerales = z.object({ documentos: z.array(z.object({ id: z.string() })) }).parse(
    guardar(await api.enviar('GET', '/documentos', 200, { token: deceA.token })),
  );
  assert.ok(!docsGenerales.documentos.some(d => d.id === docSubido));

  // Supresión: OH-31 NO expone ruta pública DELETE (pertenece a OH-45).
  for (const metodos of Object.values(api.spec.paths)) {
    assert.equal('delete' in metodos, false, 'OH-31 no debe publicar endpoints DELETE (alcance de OH-45)');
  }
  const delRes = await fetch(`${await app.getUrl()}/api/v1/ninos/${perfilA}`, {
    method: 'DELETE', headers: { Authorization: 'Bearer ' + famA.token },
  });
  assert.equal(delRes.status, 404);
  assert.equal(delRes.headers.get('cache-control'), 'no-store');
  const delBody = error.parse(await delRes.json());
  assert.equal(delBody.code, 'NO_ENCONTRADO');
  respuestasTexto.push(JSON.stringify(delBody));

  // Retiro del consentimiento base REGISTRO_ABC: bloquea uso y conserva constancia auditable y ayuda local.
  await api.enviar('POST', '/consentimientos', 201, {
    token: famA.token, body: { perfilId: perfilA, destinatarioId: famA.id, finalidad: 'REGISTRO_ABC', decision: 'RETIRAR', version },
  });
  const perfilesActivos = z.object({ perfiles: z.array(z.object({ id: z.string() })) }).parse(
    await api.enviar('GET', '/ninos', 200, { token: famA.token }),
  );
  assert.ok(!perfilesActivos.perfiles.some(p => p.id === perfilA));
  guardar(await api.enviar('GET', '/ninos/{id}', 403, { path: pathA, token: famA.token }));
  guardar(await api.enviar('POST', '/crisis', 403, { token: famA.token, body: abc(perfilA) }));
  guardar(await api.enviar('GET', '/consentimientos', 200, { token: famA.token, query: { perfilId: perfilA } }));
  guardar(await api.enviar('GET', '/catalogo', 200));
  await api.enviar('GET', '/videos/{clave}', 200, { path: { clave: 'circulo.mp4' } });

  // Auditoría y cero filtraciones de PII, notas clínicas, correos ni trazas SQL en logs o respuestas.
  const eventoAuditoria = z.union([
    z.strictObject({ evento: z.enum(['ANALISIS_LOCAL', 'DIAC']), resultado: z.string() }),
    z.strictObject({ evento: z.literal('DIAC'), resultado: z.string(), respaldoLocal: z.boolean() }),
  ]);
  assert.ok(infoCalls.mock.calls.length > 0);
  for (const call of infoCalls.mock.calls) {
    eventoAuditoria.parse(call.arguments[0]);
  }
  const sensibles = [
    aliasA, aliasB, notaA, notaB,
    famA.correo, docA.correo, deceA.correo, famB.correo, docB.correo, deceB.correo,
    'SELECT ', 'pg_', '42501', '23505',
  ];
  const todosLogs = [
    ...infoCalls.mock.calls,
    ...warnCalls.mock.calls,
    ...errorCalls.mock.calls,
  ].map(c => JSON.stringify(c.arguments));
  for (const texto of [...respuestasTexto, ...todosLogs]) {
    for (const secreto of sensibles) {
      assert.ok(!texto.includes(secreto), `Filtración detectada (${secreto})`);
    }
  }
});
