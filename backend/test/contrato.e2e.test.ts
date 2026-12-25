import 'reflect-metadata';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { iniciar } from '../src/main';
import { migrar } from '../src/migrate';
import { IdentidadService } from '../src/services/identidad.service';
import { Database } from '../src/repositories/database';
import { ClienteContrato, compatible, comprobarDocumento } from './validar-contrato';
import { postgres } from './postgres';

const entorno = { DATABASE_URL: process.env.DATABASE_URL, OHANA_INSTITUTION_ID: process.env.OHANA_INSTITUTION_ID };
let db: Awaited<ReturnType<typeof postgres>>;
let app: Awaited<ReturnType<typeof iniciar>>;
let api: ClienteContrato;
let familia: Cuenta;
let otra: Cuenta;
let perfilId: string;
const cuenta = z.object({ id: z.uuidv4(), token: z.string() });
type Cuenta = z.infer<typeof cuenta>;
const historial = '/ninos/{id}/historial';
const valorar = '/ninos/{id}/crisis/{episodioId}/valoracion';
const version = '1.0.0';
const datos = { alias: 'Sol', edad: 5 };
const aceptacion = { decision: 'ACEPTAR', version };
const error = z.strictObject({ code: z.string(), message: z.string(), traceId: z.uuidv4() });

async function registrar() {
  const login = { correo: randomUUID() + '@example.test', clave: randomUUID() };
  await api.enviar('POST', '/auth/registro', 201, { body: { ...login, rol: 'FAMILIA' } });
  return cuenta.parse(await api.enviar('POST', '/auth/login', 200, { body: login }));
}

before(async () => {
  db = await postgres();
  await migrar(db.url, db.rol);
  process.env.DATABASE_URL = db.appUrl;
  process.env.OHANA_INSTITUTION_ID = '00000000-0000-4000-8000-000000000001';
  app = await iniciar(0);
  api = new ClienteContrato(await app.getUrl(), await comprobarDocumento(app));
  familia = await registrar();
  otra = await registrar();
  const alta = await api.enviar('POST', '/ninos', 201,
    { token: familia.token, body: { ...datos, consentimiento: aceptacion } });
  perfilId = z.object({ perfil: z.object({ id: z.uuidv4() }) }).parse(alta).perfil.id;
});

after(async () => {
  try { await app?.close(); }
  finally {
    for (const [clave, valor] of Object.entries(entorno)) {
      if (valor === undefined) delete process.env[clave];
      else process.env[clave] = valor;
    }
    await db?.stop();
  }
});

void test('OH-11 G1 | OpenAPI 3.1 versionado, rutas Nest, ejemplos y respuestas HTTP reales', async () => {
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
  const body = { perfilId, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' };
  const headers = { 'Idempotency-Key': randomUUID() };
  const alta = await api.enviar('POST', '/crisis', 201, { token, body, headers });
  const { episodioId } = z.object({ episodioId: z.uuidv4() }).parse(alta);
  await api.enviar('POST', '/crisis', 409, { token, body: { ...body, antecedente: 'ESPERA' }, headers });
  await api.enviar('GET', historial, 200, { token, path });
  await api.enviar('PUT', valorar, 200, { token, path: { ...path, episodioId }, body: { efectividad: 'SI' } });
  await api.enviar('GET', historial, 200, { token, path, query: { limite: '10', desde: '0' } });
  await api.enviar('GET', '/ninos/{id}/catalogo', 200, { token, path });
  const video = { clave: 'circulo.mp4' };
  await api.enviar('GET', '/videos/{clave}', 200, { path: video });
  assert.equal(await api.enviar('GET', '/videos/{clave}', 206,
    { path: video, headers: { Range: 'bytes=0-23' } }), 24);
  await api.enviar('GET', '/videos/{clave}', 416, { path: video, headers: { Range: 'bytes=40-20' } });
  const temporal = await registrar();
  await api.enviar('POST', '/auth/logout', 204, { token: temporal.token });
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
