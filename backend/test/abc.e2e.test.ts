import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { join } from 'node:path';
import { Pool } from 'pg';
import { z } from 'zod';
import { migrar } from '../src/migrate';
import type { Efectividad, Rol } from '../src/entities/domain';
import { postgres } from './postgres';
import { claveDePrueba } from './entorno';

claveDePrueba();

let db: Awaited<ReturnType<typeof postgres>>;
let servidor: ChildProcess | undefined;
let url: string;
let familia: Cuenta;
let otra: Cuenta;
let docente: Cuenta;
let psicologo: Cuenta;
let primero: string;
let segundo: string;
let version: string;

const cuenta = z.object({ id: z.uuid(), token: z.string(), rol: z.string() });
type Cuenta = z.infer<typeof cuenta>;
const nuevo = z.object({ perfil: z.object({ id: z.uuid() }) });
const aviso = z.strictObject({
  version: z.string(), alcance: z.string().regex(/educativa/),
  acceso: z.string().min(1), retiro: z.string().min(1),
  finalidades: z.strictObject({ REGISTRO_ABC: z.string(), INTERVENCION: z.string(), HISTORIAL: z.string() }),
});
const recurso = z.object({ tecnica: z.string(), video: z.string().startsWith('/api/v1/videos/'), guia: z.string().min(10) });
const episodio = recurso.extend({ episodioId: z.uuid(), aviso });
const catalogo = z.object({ recursos: z.array(recurso).min(2) });
const historial = z.object({ episodios: z.array(z.object({
  id: z.uuid(), tecnica: z.string(), efectividad: z.string().nullable(), valoradaEn: z.iso.datetime().nullable(),
})) });

async function arrancar() {
  const child = fork(join(__dirname, 'servidor.js'), [], {
    env: { ...process.env, DATABASE_URL: db.appUrl, OHANA_INSTITUTION_ID: '00000000-0000-4000-8000-000000000001' },
    execArgv: [],
  });
  servidor = child;
  const salida = once(child, 'exit').then(() => undefined);
  const mensaje = once(child, 'message').then(([dato]: unknown[]) => dato);
  url = z.url().parse(await Promise.race([salida, mensaje]));
}

async function detener() {
  const child = servidor;
  servidor = undefined;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const fin = once(child, 'exit');
  const resultado = once(child, 'message').then(([dato]: unknown[]) => dato);
  child.send('cerrar');
  assert.deepEqual(await fin, [0, null]);
  assert.equal(await resultado, 0, 'El backend no debe hacer llamadas HTTP salientes');
}

async function api(path: string, status: number, usuario?: Cuenta, body?: unknown,
  method = body ? 'POST' : 'GET', extra: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url + '/api/v1' + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(usuario ? { Authorization: 'Bearer ' + usuario.token } : {}),
      ...extra,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(res.status, status, method + ' ' + path + ' devolvió ' + res.status);
  if (status === 204) return;
  const dato: unknown = await res.json();
  if (status >= 400) {
    z.strictObject({ code: z.string(), message: z.string(), traceId: z.uuid() }).parse(dato);
  }
  return dato;
}

async function registrar(rol: Rol) {
  const login = { correo: randomUUID() + '@example.test', clave: randomUUID() };
  const alta = z.strictObject({ id: z.uuid(), rol: z.string() }).parse(
    await api('/auth/registro', 201, undefined, { ...login, rol: 'FAMILIA' }));
  if (rol !== 'FAMILIA') {
    // Los roles profesionales y sus cursos solo se aprovisionan fuera de la API.
    const admin = new Pool({ connectionString: db.url });
    try {
      await admin.query('UPDATE users SET role=$1 WHERE id=$2', [rol, alta.id]);
      if (rol === 'DOCENTE') {
        await admin.query(`INSERT INTO teacher_assignments (institution_id,teacher_id,course_id,subject)
          SELECT institution_id,$1,id,'Arte' FROM courses WHERE intake`, [alta.id]);
      }
    } finally {
      await admin.end();
    }
  }
  const usuario = cuenta.parse(await api('/auth/login', 200, undefined, login));
  assert.equal(usuario.rol, rol);
  assert.equal(usuario.id, alta.id);
  return usuario;
}

const perfil = (edad: number) => ({ alias: 'Sol', edad, consentimiento: { version, decision: 'ACEPTAR' } });
const abc = (perfilId: string) => ({ perfilId, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' });
const ruta = (id: string) => '/ninos/' + id;
const historialDe = (id: string) => ruta(id) + '/historial';
const valorar = (id: string, episodio: string) => ruta(id) + '/crisis/' + episodio + '/valoracion';
const cierre = (id: string, episodio: string) => ruta(id) + '/crisis/' + episodio + '/cierre';
const permiso = (destino: Cuenta, finalidad: string, decision: string, perfilId = primero) =>
  ({ perfilId, destinatarioId: destino.id, version, finalidad, decision });

before(async () => {
  db = await postgres();
  await migrar(db.url, db.rol);
  await migrar(db.url, db.rol);
  await arrancar();
  version = aviso.parse(await api('/avisos', 200)).version;
  familia = await registrar('FAMILIA');
  otra = await registrar('FAMILIA');
  docente = await registrar('DOCENTE');
  psicologo = await registrar('PSICOLOGO');
  primero = nuevo.parse(await api('/ninos', 201, familia, perfil(3))).perfil.id;
  segundo = nuevo.parse(await api('/ninos', 201, familia, perfil(8))).perfil.id;
});

after(async () => {
  try { await detener(); }
  finally { if (db) await db.stop(); }
});

void test('OH-2 G1 | tres selecciones devuelven guía y MP4 local sin proveedor externo', async () => {
  const key = { 'Idempotency-Key': randomUUID() };
  const inicio = performance.now();
  const original = await api('/crisis', 201, familia, abc(primero), 'POST', key);
  const respuesta = episodio.parse(original);
  console.log('POST /crisis local en ms (una muestra):', Math.round(performance.now() - inicio));
  assert.equal(respuesta.tecnica, 'CIRCULO');
  const antesDeVideo = performance.now();
  const mp4 = await fetch(url + respuesta.video);
  assert.equal(mp4.status, 200);
  assert.equal(mp4.headers.get('content-type'), 'video/mp4');
  const bytes = Buffer.from(await mp4.arrayBuffer());
  console.log('MP4 completo local en ms (una muestra):', Math.round(performance.now() - antesDeVideo));
  assert.equal(bytes.toString('ascii', 4, 8), 'ftyp');
  assert.ok(bytes.includes('moov') && bytes.includes('mdat'));
  const antesDeRango = performance.now();
  const rango = await fetch(url + respuesta.video, { headers: { range: 'bytes=0-23' } });
  assert.equal(rango.status, 206);
  assert.deepEqual(Buffer.from(await rango.arrayBuffer()), bytes.subarray(0, 24));
  console.log('Rango MP4 local en ms (una muestra):', Math.round(performance.now() - antesDeRango));
  const copia = await api('/crisis', 201, familia, abc(primero), 'POST', key);
  assert.deepEqual(copia, original);
  await api('/crisis', 409, familia, { ...abc(primero), antecedente: 'CAMBIO' }, 'POST', key);
  assert.equal(historial.parse(await api(historialDe(primero), 200, familia)).episodios.length, 1);
});

void test('OH-2 G2 | la valoración persiste tras reiniciar el proceso y cambia la prioridad solo en su perfil', async () => {
  const inicial = episodio.parse(await api('/crisis', 201, familia, abc(primero)));
  assert.equal(inicial.tecnica, 'CIRCULO');
  await api(valorar(primero, inicial.episodioId), 200, familia, { efectividad: 'NO' }, 'PUT');
  await api(valorar(primero, inicial.episodioId), 409, familia, { efectividad: 'SI' }, 'PUT');
  const pid = servidor?.pid;
  await detener();
  await arrancar();
  assert.notEqual(servidor?.pid, pid);
  const propios = z.object({ perfiles: z.array(z.object({ id: z.uuid() })) }).parse(await api('/ninos', 200, familia));
  assert.deepEqual(propios.perfiles.map(p => p.id).sort(), [primero, segundo].sort());
  const registros = historial.parse(await api(historialDe(primero), 200, familia));
  const guardado = registros.episodios.find(e => e.id === inicial.episodioId);
  assert.equal(guardado?.efectividad, 'NO');
  assert.ok(guardado.valoradaEn);
  const orden = catalogo.parse(await api(ruta(primero) + '/catalogo', 200, familia));
  assert.equal(orden.recursos[0]?.tecnica, 'HORIZONTE');
  const siguiente = episodio.parse(await api('/crisis', 201, familia, abc(primero)));
  assert.equal(siguiente.tecnica, 'HORIZONTE');
  assert.notEqual(siguiente.video, inicial.video);
  await api(valorar(primero, siguiente.episodioId), 200, familia, { efectividad: 'SI' }, 'PUT');
  assert.deepEqual(historial.parse(await api(historialDe(segundo), 200, familia)).episodios, []);
  const independiente = episodio.parse(await api('/crisis', 201, familia, abc(segundo)));
  assert.equal(independiente.video, inicial.video);
  await api(valorar(segundo, inicial.episodioId), 404, familia, { efectividad: 'NO' }, 'PUT');
});

void test('OH-2 G3 | historial sin permiso devuelve 403 indistinguible de un perfil inexistente', async () => {
  for (const usuario of [otra, docente, psicologo]) {
    for (const id of [primero, randomUUID()]) {
      const error = await api(historialDe(id), 403, usuario);
      z.strictObject({
        code: z.literal('ACCESO_DENEGADO'),
        message: z.literal('No tienes permiso para esta operación.'),
        traceId: z.uuid(),
      }).parse(error);
    }
    await api('/crisis', 403, usuario, abc(primero));
    await api(ruta(primero), 403, usuario);
    await api('/consentimientos?perfilId=' + primero, 403, usuario);
  }
  await api(historialDe(primero), 401);
  const ajenos = z.object({ perfiles: z.array(z.unknown()) }).parse(await api('/ninos', 200, otra));
  assert.deepEqual(ajenos.perfiles, []);
  await api('/ninos', 403, docente);
  await api(historialDe(primero), 401, { ...familia, token: 'x'.repeat(43) });
});

void test('DTO estrictos, permisos de gestión, aviso versionado y errores uniformes', async () => {
  await api('/ninos', 403, docente, perfil(4));
  await api('/ninos', 400, familia, perfil(2));
  await api('/ninos', 400, familia, perfil(9));
  await api('/ninos', 400, familia, { alias: 'Sol', edad: 4 });
  await api('/ninos', 409, familia, { ...perfil(4), consentimiento: { version: '0', decision: 'ACEPTAR' } });
  await api(ruta(primero), 403, otra, { alias: 'Luz', edad: 4 }, 'PUT');
  await api(ruta(primero), 200, familia, { alias: 'Luz', edad: 4 }, 'PUT');
  await api('/crisis', 400, familia, { ...abc(primero), conducta: null });
  await api('/crisis', 400, familia, { ...abc(primero), rol: 'FAMILIA' });
  await api('/crisis', 400, familia, { ...abc(primero), consecuencia: undefined });
  await api(historialDe('xyz'), 400, familia);
  await api(historialDe(primero) + '?limite=0', 400, familia);
  await api('/videos/inexistente.mp4', 404);
  await api('/auth/logout', 204, otra, undefined, 'POST');
  await api(ruta(primero), 401, otra);
});

void test('Consentimiento por finalidad, rechazo, retiro y continuidad de la ayuda pública', async () => {
  const decidir = (finalidad: string, destino: Cuenta, decision: string, status = 201) =>
    api('/consentimientos', status, familia, permiso(destino, finalidad, decision));
  await decidir('HISTORIAL', docente, 'ACEPTAR', 400);
  await decidir('INTERVENCION', docente, 'ACEPTAR');
  const permisos = '/autorizaciones?perfilId=' + primero;
  assert.deepEqual(await api(permisos, 200, docente), { intervencion: true, historial: false });
  const propio = episodio.parse(await api('/crisis', 201, docente, abc(primero)));
  await api(historialDe(primero), 403, docente);
  await api(valorar(primero, propio.episodioId), 404, familia, { efectividad: 'NO' }, 'PUT');
  await api(valorar(primero, propio.episodioId), 200, docente, { efectividad: 'PARCIAL' }, 'PUT');
  await decidir('INTERVENCION', docente, 'RETIRAR');
  await api(permisos, 403, docente);
  await api('/crisis', 403, docente, abc(primero));
  await decidir('HISTORIAL', psicologo, 'RECHAZAR');
  await api(historialDe(primero), 403, psicologo);
  await decidir('HISTORIAL', psicologo, 'ACEPTAR');
  assert.deepEqual(await api(permisos, 200, psicologo), { intervencion: false, historial: true });
  await api(historialDe(primero), 200, psicologo);
  await api(historialDe(segundo), 403, psicologo);
  await api('/crisis', 403, psicologo, abc(primero));
  await decidir('HISTORIAL', psicologo, 'RETIRAR');
  await api(permisos, 403, psicologo);
  await api(historialDe(primero), 403, psicologo);
  await decidir('HISTORIAL', psicologo, 'ACEPTAR');
  await decidir('REGISTRO_ABC', familia, 'RETIRAR');
  const activos = z.object({ perfiles: z.array(z.object({ id: z.uuid() })) }).parse(await api('/ninos', 200, familia));
  assert.deepEqual(activos.perfiles, [{ id: segundo }]);
  await api(historialDe(primero), 403, psicologo);
  await api('/crisis', 403, familia, abc(primero));
  catalogo.parse(await api('/catalogo', 200));
  await decidir('REGISTRO_ABC', familia, 'ACEPTAR');
  await api(historialDe(primero), 403, psicologo);
  const datos = await api('/consentimientos?perfilId=' + primero, 200, familia);
  const auditoria = z.object({ decisiones: z.array(z.object({
    version: z.literal(version), decision: z.string(), momento: z.iso.datetime(),
    autorizanteId: z.literal(familia.id), destinatarioId: z.uuid(),
  })) }).parse(datos);
  assert.deepEqual(auditoria.decisiones.filter(d => d.destinatarioId === psicologo.id).map(d => d.decision),
    ['ACEPTAR', 'RETIRAR', 'ACEPTAR', 'RECHAZAR']);
});

void test('OpenAPI v1 expone rutas, cuerpo ABC cerrado y seguridad del historial', async () => {
  const spec = await api('/openapi.json', 200);
  const docs = z.object({
    openapi: z.literal('3.1.0'), servers: z.array(z.object({ url: z.literal('/api/v1') })).min(1),
    paths: z.object({
      '/crisis': z.object({ post: z.object({
        requestBody: z.object({ content: z.object({ 'application/json': z.object({ schema: z.object({
          required: z.array(z.string()), additionalProperties: z.literal(false),
        }) }) }) }),
      }) }),
      '/ninos/{id}/historial': z.object({ get: z.object({ security: z.array(z.object({ bearer: z.array(z.string()) })).min(1) }) }),
      '/avisos': z.object({ get: z.object({}) }),
      '/consentimientos': z.object({ get: z.object({}), post: z.object({}) }),
    }),
  }).parse(spec);
  const schema = docs.paths['/crisis'].post.requestBody.content['application/json'].schema;
  assert.deepEqual(schema.required, ['perfilId', 'antecedente', 'conducta', 'consecuencia']);
});

void test('OH-35 | psicología requiere dos permisos vigentes y el retiro base impide reutilizarlos', async () => {
  const id = nuevo.parse(await api('/ninos', 201, familia, perfil(5))).perfil.id;
  const autorizar = ruta(id) + '/consentimiento-analisis';
  const analizar = (estado: number) => api(ruta(id) + '/analisis', estado, psicologo, { ambito: 'GENERAL' });
  const datos = { destinatarioId: psicologo.id, version: '1.0.0', decision: 'ACEPTAR' };
  const delegar = () => api('/consentimientos', 201, familia, permiso(psicologo, 'HISTORIAL', 'ACEPTAR', id));
  for (let i = 0; i < 3; i++) await api('/crisis', 201, familia, abc(id));
  await delegar();
  await analizar(403);
  await api(autorizar, 403, psicologo, datos);
  await api(autorizar, 409, familia, { ...datos, version: '0' });
  await api(autorizar, 201, familia, datos);
  await analizar(200);
  await api('/consentimientos', 201, familia, permiso(familia, 'REGISTRO_ABC', 'RETIRAR', id));
  await analizar(403);
  await api('/consentimientos', 201, familia, permiso(familia, 'REGISTRO_ABC', 'ACEPTAR', id));
  await delegar();
  await analizar(403);
  await api(autorizar, 201, familia, datos);
  await analizar(200);
});

void test('OH-13 G1–G3 | dos técnicas valoradas sobreviven al reinicio y el otro perfil conserva el orden base', async () => {
  const id = nuevo.parse(await api('/ninos', 201, familia, perfil(5))).perfil.id;
  const otro = nuevo.parse(await api('/ninos', 201, familia, perfil(5))).perfil.id;
  const base = catalogo.parse(await api('/catalogo', 200)).recursos;
  const orden = async (perfilId: string) =>
    catalogo.parse(await api(ruta(perfilId) + '/catalogo', 200, familia)).recursos;
  const iniciar = async () => episodio.parse(await api('/crisis', 201, familia, abc(id)));
  const cerrar = async (inicio: z.infer<typeof episodio>, efectividad?: Efectividad | null) => {
    const path = cierre(id, inicio.episodioId);
    const body = { efectividad };
    const respuesta = await api(path, 200, familia, body, 'PUT');
    const { episodio: fin } = z.object({ episodio: z.object({
      id: z.literal(inicio.episodioId), perfilId: z.literal(id), tecnica: z.literal(inicio.tecnica),
      video: z.literal(inicio.video), efectividad: z.literal(efectividad ?? null),
      cerradoEn: z.iso.datetime(), valoradaEn: z.iso.datetime().nullable(),
    }) }).parse(respuesta);
    assert.equal(fin.valoradaEn, efectividad == null ? null : fin.cerradoEn);
    assert.deepEqual(await api(path, 200, familia, body, 'PUT'), respuesta);
    return fin;
  };

  // Dos episodios del círculo antes de recibir la primera respuesta.
  const inicial = await iniciar();
  const pendiente = await iniciar();
  const no = await cerrar(inicial, 'NO');
  assert.equal(no.tecnica, 'CIRCULO');
  assert.deepEqual(await orden(id), [...base].reverse());
  const omitida = await cerrar(await iniciar());
  const sinRespuesta = await iniciar();
  const nula = await cerrar(sinRespuesta, null);
  const parcial = await cerrar(await iniciar(), 'PARCIAL');
  assert.equal(parcial.tecnica, 'HORIZONTE');
  const si = await cerrar(pendiente, 'SI');
  // HORIZONTE = 1 frente a CIRCULO = 0,5. Incluir las dos ausencias invertiría el orden.
  assert.deepEqual(await orden(id), [...base].reverse());
  await api(valorar(id, no.id), 409, familia, { efectividad: 'SI' }, 'PUT');
  await api(cierre(id, si.id), 409, familia, {}, 'PUT');

  const pid = servidor?.pid;
  await detener();
  await arrancar();
  assert.notEqual(servidor?.pid, pid);
  const guardados = historial.parse(await api(historialDe(id), 200, familia)).episodios;
  assert.equal(guardados.length, 5);
  for (const { id, tecnica, efectividad, valoradaEn } of [no, si, parcial, nula, omitida]) {
    assert.deepEqual(guardados.find(e => e.id === id), { id, tecnica, efectividad, valoradaEn });
  }
  assert.deepEqual(await cerrar(sinRespuesta), nula);
  assert.deepEqual(await orden(id), [...base].reverse());
  assert.deepEqual(await orden(otro), base);
  assert.deepEqual(catalogo.parse(await api('/catalogo', 200)).recursos, base);
  assert.equal((await iniciar()).tecnica, 'HORIZONTE');
});

void test('OH-13 G1 | dos cierres simultáneos incompatibles conservan una sola respuesta', async () => {
  const id = nuevo.parse(await api('/ninos', 201, familia, perfil(6))).perfil.id;
  const { episodioId } = episodio.parse(await api('/crisis', 201, familia, abc(id)));
  const enviar = (ruta: string, efectividad: Efectividad) => fetch(url + '/api/v1' + ruta, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + familia.token },
    body: JSON.stringify({ efectividad }), signal: AbortSignal.timeout(15000),
  });
  const [si, no] = await Promise.all([
    enviar(valorar(id, episodioId), 'SI'), enviar(cierre(id, episodioId), 'NO'),
  ]);
  assert.deepEqual([si.status, no.status].sort(), [200, 409]);
  const esperada = si.ok ? 'SI' : 'NO';
  const fin = z.object({ episodio: z.object({
    id: z.literal(episodioId), efectividad: z.literal(esperada), valoradaEn: z.iso.datetime(),
  }) }).parse(await (si.ok ? si : no).json());
  z.strictObject({ code: z.literal('CONFLICTO'), message: z.string(), traceId: z.uuid() })
    .parse(await (si.ok ? no : si).json());
  const registros = historial.parse(await api(historialDe(id), 200, familia));
  assert.deepEqual(registros.episodios, [{ ...fin.episodio, tecnica: 'CIRCULO' }]);
});
