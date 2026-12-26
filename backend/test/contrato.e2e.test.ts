import 'reflect-metadata';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';
import { iniciar } from '../src/main';
import { migrar } from '../src/migrate';
import { IdentidadService } from '../src/services/identidad.service';
import { Database } from '../src/repositories/database';
import { ClienteContrato, compatible, comprobarDocumento } from './validar-contrato';
import { postgres } from './postgres';
import { claveDePrueba } from './entorno';

claveDePrueba();

const entorno = { DATABASE_URL: process.env.DATABASE_URL, OHANA_INSTITUTION_ID: process.env.OHANA_INSTITUTION_ID };
let db: Awaited<ReturnType<typeof postgres>>;
let app: Awaited<ReturnType<typeof iniciar>>;
let api: ClienteContrato;
let familia: Cuenta;
let otra: Cuenta;
let representante: Cuenta;
let docente: Cuenta;
let dece: Cuenta;
let admin: Pool;
let perfilId: string;
const cuenta = z.object({ id: z.uuidv4(), token: z.string() });
type Cuenta = z.infer<typeof cuenta>;
const historial = '/ninos/{id}/historial';
const valorar = '/ninos/{id}/crisis/{episodioId}/valoracion';
const version = '1.1.0';
const datos = { alias: 'Sol', edad: 5 };
const aceptacion = { decision: 'ACEPTAR', version };
const error = z.strictObject({ code: z.string(), message: z.string(), traceId: z.uuidv4() });

async function registrar() {
  const login = { correo: randomUUID() + '@example.test', clave: randomUUID() };
  await api.enviar('POST', '/auth/registro', 201, { body: { ...login, rol: 'FAMILIA' } });
  return cuenta.parse(await api.enviar('POST', '/auth/login', 200, { body: login }));
}

async function aprovisionar(rol: 'REPRESENTANTE' | 'DOCENTE' | 'DECE_INCLUSION') {
  const login = { correo: randomUUID() + '@example.test', clave: randomUUID() };
  const alta = await api.enviar('POST', '/auth/registro', 201, { body: { ...login, rol: 'FAMILIA' } });
  const { id } = z.object({ id: z.uuid() }).parse(alta);
  await admin.query('UPDATE users SET role=$1 WHERE id=$2', [rol, id]);
  const resultado = await api.enviar('POST', '/auth/institucional', 200, { body: login });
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

before(async () => {
  db = await postgres();
  await migrar(db.url, db.rol);
  admin = new Pool({ connectionString: db.url });
  process.env.DATABASE_URL = db.appUrl;
  process.env.OHANA_INSTITUTION_ID = '00000000-0000-4000-8000-000000000001';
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
    for (const [clave, valor] of Object.entries(entorno)) {
      if (valor === undefined) delete process.env[clave];
      else process.env[clave] = valor;
    }
    await admin?.end();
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
  const id = await crearPerfil();
  await decidir(id, docente, 'INTERVENCION', 'ACEPTAR');
  await api.enviar('GET', pautas, 200, { path: { id }, token: docente.token });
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
