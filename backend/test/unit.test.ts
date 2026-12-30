import { test } from 'node:test';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { PassThrough, Readable } from 'node:stream';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import {
  analisis, chat, cierre, consultaVoz, diac, nuevoPerfil, observacion, seleccion, tresToques, validacionDiac, valoracion,
} from '../src/dtos/requests';
import type { Adulto, Consentimiento, Recurso } from '../src/entities/domain';
import { priorizar } from '../src/services/crisis.service';
import { aviso, avisoAnalisis, avisoAnalisisExterno, permite, permiteAnalisis } from '../src/services/perfiles.service';
import { anonimizar } from '../src/services/anonimizacion';
import { prepararBorrador, prepararDiac } from '../src/services/borrador';
import { consultarMotor, temaDeAula } from '../src/services/analisis.service';
import { procesarVoz } from '../src/services/voz.service';
import { VozLocal } from '../src/repositories/voz.local';
import {
  configurarGemini, GeminiApiAdapter, parsearTimeoutGemini, proveedorIA,
} from '../src/repositories/gemini-api.adapter';
import { MotorPedagogicoLocal } from '../src/repositories/motor-pedagogico.local';
import { randomBytes, randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { configurarJwt, JwtStrategy } from '../src/auth/jwt.strategy';
import { ErrorDominio } from '../src/entities/errores';

const base: Recurso[] = ['A', 'B'].map(tecnica => ({ tecnica, guia: '', video: '' }));
const perfil = { id: randomUUID(), familiaId: randomUUID(), alias: 'Sol', edad: 5 };
const psicologo: Adulto = { id: randomUUID(), rol: 'PSICOLOGO' };
const registro: Consentimiento = {
  perfilId: perfil.id, momento: new Date(), finalidad: 'REGISTRO_ABC', version: aviso.version,
  autorizanteId: perfil.familiaId, destinatarioId: perfil.familiaId, decision: 'ACEPTAR',
};
const historial: Consentimiento = { ...registro, finalidad: 'HISTORIAL', destinatarioId: psicologo.id };

void test('OH-35 G1 | el motor local recibe una sola categoría general de una mayoría recurrente', async () => {
  const motor = new MotorPedagogicoLocal();
  for (const [antecedente, categoria] of [['RUIDO','AMBIENTE'], ['CAMBIO','TRANSICIONES'], ['ESPERA','TIEMPOS']] as const) {
    const contexto = anonimizar([{ antecedente }, { antecedente }, { antecedente }, { antecedente: 'OTRO' }]);
    assert.equal(contexto, categoria);
    const respuesta = await consultarMotor(motor, contexto);
    const borrador = prepararBorrador(contexto, 'GENERAL', respuesta);
    assert.equal(borrador.estado, 'PENDIENTE_VALIDACION_HUMANA');
    assert.equal(borrador.requiereValidacionHumana, true);
    assert.equal(borrador.exportable, false);
    assert.ok(borrador.sugerencias[0]);
  }
});

void test('OH-35 G2 | sin historial y autorización posterior, sin mayoría o con datos residuales se bloquea', () => {
  const permiso: Consentimiento = { ...historial, finalidad: 'ANALISIS_LOCAL', version: avisoAnalisis.version };
  assert.ok(permiteAnalisis(psicologo, perfil, [permiso, historial, registro]));
  for (const decisiones of [[registro], [permiso, registro], [historial, registro],
    [historial, permiso, registro], [registro, permiso, historial],
    [{ ...permiso, version: '0' }, historial, registro],
    [{ ...permiso, destinatarioId: randomUUID() }, historial, registro],
    [{ ...permiso, decision: 'RETIRAR' as const }, historial, registro]]) {
    assert.ok(!permiteAnalisis(psicologo, perfil, decisiones));
  }
  const ruido = { antecedente: 'RUIDO' };
  const cambio = { antecedente: 'CAMBIO' };
  for (const filas of [[], [ruido, ruido], [ruido, ruido, ruido, cambio, cambio, cambio],
    [ruido, ruido, ruido, { antecedente: 'Sol' }], [ruido, ruido, { ...ruido, audio: Buffer.of(1) }]]) {
    assert.throws(() => anonimizar(filas), { motivo: 'riesgo' });
  }
  for (const campo of ['nombre','cedula','correo','telefono','direccion','documento','adjunto','imagen','voz']) {
    assert.ok(!analisis.safeParse({ ambito: 'AULA', [campo]: 'sintético' }).success);
  }
});

void test('OH-35 | ANALISIS_EXTERNO_IA es independiente de ANALISIS_LOCAL y requiere autorización vigente', () => {
  const local: Consentimiento = { ...historial, finalidad: 'ANALISIS_LOCAL', version: avisoAnalisis.version };
  const externo: Consentimiento = { ...historial, finalidad: 'ANALISIS_EXTERNO_IA', version: avisoAnalisisExterno.version };
  // Solo ANALISIS_LOCAL nunca autoriza el envío externo.
  assert.ok(permiteAnalisis(psicologo, perfil, [local, historial, registro], 'ANALISIS_LOCAL'));
  assert.ok(!permiteAnalisis(psicologo, perfil, [local, historial, registro], 'ANALISIS_EXTERNO_IA'));
  // Con autorización externa vigente posterior a HISTORIAL se permite.
  assert.ok(permiteAnalisis(psicologo, perfil, [externo, local, historial, registro], 'ANALISIS_EXTERNO_IA'));
  for (const decisiones of [
    [registro],
    [externo, registro],
    [historial, externo, registro],
    [registro, externo, historial],
    [{ ...externo, version: '0' }, historial, registro],
    [{ ...externo, destinatarioId: randomUUID() }, historial, registro],
    [{ ...externo, decision: 'RECHAZAR' as const }, externo, historial, registro],
    [{ ...externo, decision: 'RETIRAR' as const }, externo, historial, registro],
  ]) {
    assert.ok(!permiteAnalisis(psicologo, perfil, decisiones, 'ANALISIS_EXTERNO_IA'));
  }
  // Retirar el permiso externo no invalida ANALISIS_LOCAL ni HISTORIAL.
  const retiroExterno: Consentimiento = { ...externo, decision: 'RETIRAR' };
  assert.ok(permite(psicologo, perfil, 'HISTORIAL', [retiroExterno, local, historial, registro]));
  assert.ok(permiteAnalisis(psicologo, perfil, [retiroExterno, local, historial, registro], 'ANALISIS_LOCAL'));
  assert.ok(!permiteAnalisis(psicologo, perfil, [retiroExterno, local, historial, registro], 'ANALISIS_EXTERNO_IA'));
});

void test('OH-35 G3 | ningún texto del motor, prescripción, diagnóstico ni cita inventada llega al borrador', () => {
  for (const salida of [null, 'texto', { ajuste: 'Diagnóstico clínico' }, { ajuste: 'Prescribir medicamento' },
    { ajuste: 'ESPACIO_TRANQUILO', fuente: 'inventada' }, { ajuste: 'TURNO_VISIBLE', exportable: true },
    { ajuste: 'SECUENCIA_VISUAL', requiereValidacionHumana: false }]) {
    assert.throws(() => prepararBorrador('AMBIENTE', 'AULA', salida), { motivo: 'salida' });
  }
});

void test('OH-35 G4 | el vencimiento cancela la espera aunque el motor no responda', async () => {
  let cancelacion: AbortSignal | undefined;
  const resultado = consultarMotor({ analizar: (_, signal) => {
    cancelacion = signal;
    return new Promise<never>(() => undefined);
  } }, 'AMBIENTE', 10);
  await assert.rejects(resultado, { motivo: 'indisponible' });
  assert.equal(cancelacion?.aborted, true);
});

interface PeticionSimulada {
  method: string | undefined;
  url: string | undefined;
  apiKey: string | string[] | undefined;
  body: string;
}

async function servidorGeminiSimulado(
  responder: (req: PeticionSimulada) => { status: number; body: string; delayMs?: number },
) {
  const recibidas: PeticionSimulada[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    const trozos: Buffer[] = [];
    req.on('data', (chunk: Buffer) => { trozos.push(chunk); });
    req.on('end', () => {
      const registro: PeticionSimulada = {
        method: req.method,
        url: req.url,
        apiKey: req.headers['x-goog-api-key'],
        body: Buffer.concat(trozos).toString('utf8'),
      };
      recibidas.push(registro);
      const { status, body, delayMs } = responder(registro);
      const enviar = () => {
        if (res.writableEnded || res.destroyed) return;
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(body);
      };
      if (delayMs) {
        const timer = setTimeout(enviar, delayMs);
        res.on('close', () => clearTimeout(timer));
      } else {
        enviar();
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    recibidas,
    cerrar: async () => {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

void test('OH-35 Gemini | configuración de proveedor y valores por defecto', () => {
  assert.equal(proveedorIA({}), 'local');
  assert.equal(proveedorIA({ IA_PROVIDER: '   ' }), 'local');
  assert.equal(proveedorIA({ IA_PROVIDER: 'local' }), 'local');
  assert.equal(proveedorIA({ IA_PROVIDER: 'GEMINI' }), 'gemini');
  assert.throws(() => proveedorIA({ IA_PROVIDER: 'otro' }), /IA_PROVIDER/);
  assert.deepEqual(configurarGemini({}), {
    apiKey: '',
    model: 'gemini-2.5-flash',
    baseUrl: 'https://generativelanguage.googleapis.com',
    timeoutMs: 8000,
  });
  assert.equal(
    configurarGemini({ GEMINI_API_BASE_URL: 'http://127.0.0.1:9999///' }).baseUrl,
    'http://127.0.0.1:9999',
  );
  assert.equal(parsearTimeoutGemini('0'), 8000);
  assert.equal(parsearTimeoutGemini('-5'), 8000);
  assert.equal(parsearTimeoutGemini('abc'), 8000);
  assert.equal(parsearTimeoutGemini('2500'), 2500);
});

void test('OH-35 Gemini G1 | envía solo la categoría con x-goog-api-key y produce borrador validable', async t => {
  const ajustes = { AMBIENTE: 'ESPACIO_TRANQUILO', TRANSICIONES: 'SECUENCIA_VISUAL', TIEMPOS: 'TURNO_VISIBLE' };
  const sim = await servidorGeminiSimulado(req => {
    const parsed = JSON.parse(req.body) as { contents: [{ parts: [{ text: string }] }] };
    const { categoria } = JSON.parse(parsed.contents[0].parts[0].text) as { categoria: keyof typeof ajustes };
    const parts = categoria === 'TRANSICIONES'
      ? [{ thought: true, text: 'razonamiento interno' }, { text: JSON.stringify({ ajuste: ajustes[categoria] }) }]
      : [{ text: JSON.stringify({ ajuste: ajustes[categoria] }) }];
    return { status: 200, body: JSON.stringify({ candidates: [{ content: { parts } }] }) };
  });
  t.after(() => sim.cerrar());

  const adapter = new GeminiApiAdapter({
    apiKey: 'clave-sintetica-unit',
    model: 'gemini-2.5-flash',
    baseUrl: sim.baseUrl,
    timeoutMs: 2000,
  });

  for (const [antecedente, categoria] of [['RUIDO', 'AMBIENTE'], ['CAMBIO', 'TRANSICIONES'], ['ESPERA', 'TIEMPOS']] as const) {
    const contexto = anonimizar([{ antecedente }, { antecedente }, { antecedente }, { antecedente: 'OTRO' }]);
    assert.equal(contexto, categoria);
    const respuesta = await consultarMotor(adapter, contexto, 2000);
    const borrador = prepararBorrador(contexto, 'AULA', respuesta);
    assert.equal(borrador.estado, 'PENDIENTE_VALIDACION_HUMANA');
    assert.equal(borrador.requiereValidacionHumana, true);
    assert.equal(borrador.exportable, false);
    assert.deepEqual(borrador.referencias.map(r => r.tema), ['LOEI', 'DIAC', 'NEE', 'SALUD_MENTAL']);
  }

  assert.equal(sim.recibidas.length, 3);
  for (const [indice, categoria] of (['AMBIENTE', 'TRANSICIONES', 'TIEMPOS'] as const).entries()) {
    const req = sim.recibidas[indice]!;
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1beta/models/gemini-2.5-flash:generateContent');
    assert.equal(req.apiKey, 'clave-sintetica-unit');
    assert.ok(!req.url.includes('clave-sintetica-unit'));
    const body = JSON.parse(req.body) as { contents: [{ role: string; parts: [{ text: string }] }] };
    assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: JSON.stringify({ categoria }) }] }]);
    for (const dato of ['Sol', 'LLANTO', 'PAUSA', 'RUIDO', 'CAMBIO', 'ESPERA', 'clave-sintetica-unit']) {
      assert.ok(!req.body.includes(dato));
    }
  }
});

void test('OH-35 Gemini G3 | rechaza diagnósticos, prescripciones, prosa, campos extra y sobres vacíos', async t => {
  const respuestas = [
    JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ajuste":"Diagnóstico clínico TEA"}' }] } }] }),
    JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ajuste":"Prescribir medicamento"}' }] } }] }),
    JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Texto libre sin JSON' }] } }] }),
    JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ajuste":"ESPACIO_TRANQUILO","fuente":"inventada"}' }] } }] }),
    JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ajuste":"TURNO_VISIBLE","requiereValidacionHumana":false}' }] } }] }),
    JSON.stringify({ candidates: [] }),
    'no-es-json',
  ];
  let idx = 0;
  const sim = await servidorGeminiSimulado(() => ({ status: 200, body: respuestas[idx++] ?? '{}' }));
  t.after(() => sim.cerrar());

  const adapter = new GeminiApiAdapter({
    apiKey: 'clave-sintetica-unit',
    model: 'gemini-2.5-flash',
    baseUrl: sim.baseUrl,
    timeoutMs: 2000,
  });

  for (let i = 0; i < respuestas.length; i++) {
    const respuesta = await consultarMotor(adapter, 'AMBIENTE', 2000);
    assert.throws(() => prepararBorrador('AMBIENTE', 'AULA', respuesta), { motivo: 'salida' });
  }
});

void test('OH-35 Gemini G4 | 503, 429, 500, clave vacía, timeout y abort devuelven indisponible', async t => {
  let modo: 'status' | 'lento' = 'status';
  let statusActual = 503;
  const sim = await servidorGeminiSimulado(() => modo === 'lento'
    ? { status: 200, body: '{}', delayMs: 400 }
    : { status: statusActual, body: JSON.stringify({ error: { message: 'detalle-interno' } }) });
  t.after(() => sim.cerrar());

  const sinClave = new GeminiApiAdapter({
    apiKey: '',
    model: 'gemini-2.5-flash',
    baseUrl: sim.baseUrl,
    timeoutMs: 2000,
  });
  await assert.rejects(sinClave.analizar('AMBIENTE', new AbortController().signal), { motivo: 'indisponible' });
  assert.equal(sim.recibidas.length, 0);

  const adapter = new GeminiApiAdapter({
    apiKey: 'clave-sintetica-unit',
    model: 'gemini-2.5-flash',
    baseUrl: sim.baseUrl,
    timeoutMs: 80,
  });
  for (const status of [503, 429, 500]) {
    statusActual = status;
    await assert.rejects(adapter.analizar('AMBIENTE', new AbortController().signal), { motivo: 'indisponible' });
  }

  modo = 'lento';
  await assert.rejects(adapter.analizar('AMBIENTE', new AbortController().signal), { motivo: 'indisponible' });

  const abortado = new AbortController();
  abortado.abort();
  const llamadasAntes = sim.recibidas.length;
  await assert.rejects(adapter.analizar('AMBIENTE', abortado.signal), { motivo: 'indisponible' });
  assert.equal(sim.recibidas.length, llamadasAntes);
});

void test('Sin datos o en empate se mantiene el orden base y el catálogo no muta', () => {
  assert.deepEqual(priorizar(base, []), base);
  assert.deepEqual(priorizar(base, [
    { tecnica: 'A', efectividad: 'SI', cantidad: 1 },
    { tecnica: 'B', efectividad: 'SI', cantidad: 2 },
  ]), base);
  assert.equal(priorizar(base, [{ tecnica: 'A', efectividad: 'NO', cantidad: 1 }])[0]?.tecnica, 'B');
  assert.equal(base[0]?.tecnica, 'A');
});

void test('La media por técnica incorpora SI, PARCIAL y NO, sin premiar el volumen', () => {
  assert.equal(priorizar(base, [
    { tecnica: 'A', efectividad: 'SI', cantidad: 3 },
    { tecnica: 'A', efectividad: 'NO', cantidad: 2 },
    { tecnica: 'B', efectividad: 'PARCIAL', cantidad: 1 },
  ])[0]?.tecnica, 'B');
});

void test('OH-13 G1 | el cierre conserva cada opción y permite omitirla sin ampliar el DTO de valoración', () => {
  for (const efectividad of ['SI', 'PARCIAL', 'NO']) {
    assert.deepEqual(cierre.parse({ efectividad }), { efectividad });
    assert.deepEqual(valoracion.parse({ efectividad }), { efectividad });
  }
  for (const datos of [{}, { efectividad: null }]) {
    assert.deepEqual(cierre.parse(datos), datos);
    assert.ok(!valoracion.safeParse(datos).success);
  }
  for (const datos of [{ efectividad: false }, { efectividad: '' }, { efectividad: 'OTRA' },
    { efectividad: 'SI', tecnica: 'B' }, { perfilId: perfil.id }]) {
    assert.ok(!cierre.safeParse(datos).success);
  }
});

void test('OH-13 G2 y G3 | la ausencia no diluye la media ni cambia el desempate o el catálogo de otro perfil', () => {
  const omitidas = { tecnica: 'B', efectividad: null, cantidad: 100 };
  const parcial = { tecnica: 'A', efectividad: 'PARCIAL', cantidad: 1 } as const;
  const si = { tecnica: 'B', efectividad: 'SI', cantidad: 1 } as const;
  const inverso = [...base].reverse();
  assert.deepEqual(priorizar(base, [omitidas, parcial, si]), inverso);
  assert.deepEqual(priorizar(base, [si, parcial, omitidas]), inverso);
  assert.deepEqual(priorizar(inverso, [omitidas]), inverso);
  assert.deepEqual(priorizar(inverso, [parcial, { ...parcial, tecnica: 'B' }]), inverso);
  assert.deepEqual(priorizar(base, []).map(r => r.tecnica), ['A', 'B']);
});

void test('La edad es un entero de 3 a 8 sin conversiones implícitas', () => {
  for (const edad of [2, 3, 5.5, 8, 9, '4', null]) {
    const datos = { edad, alias: 'Sol', consentimiento: { version: aviso.version, decision: 'ACEPTAR' } };
    assert.equal(nuevoPerfil.safeParse(datos).success, edad === 3 || edad === 8);
  }
});

void test('ABC exige las tres categorías y rechaza texto libre y campos inyectados', () => {
  const abc = { perfilId: perfil.id, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' };
  assert.ok(seleccion.safeParse(abc).success);
  for (const cambio of [{ conducta: null }, { antecedente: 'descripción' }, { consecuencia: undefined }, { autorId: 'x' }]) {
    assert.equal(seleccion.safeParse({ ...abc, ...cambio }).success, false);
  }
});

void test('El rol, la finalidad, la versión y el vínculo son necesarios', () => {
  const decisiones = [historial, registro];
  assert.ok(permite(psicologo, perfil, 'HISTORIAL', decisiones));
  assert.ok(!permite({ ...psicologo, rol: 'DOCENTE' }, perfil, 'HISTORIAL', decisiones));
  assert.ok(!permite(psicologo, perfil, 'INTERVENCION', decisiones));
  assert.ok(!permite({ ...psicologo, id: randomUUID() }, perfil, 'HISTORIAL', decisiones));
  assert.ok(!permite(psicologo, perfil, 'HISTORIAL', [{ ...historial, version: 'anterior' }, registro]));
});

void test('Renovar el registro base no reactiva accesos anteriores', () => {
  assert.ok(!permite(psicologo, perfil, 'HISTORIAL', [registro, historial]));
  assert.ok(!permite(psicologo, perfil, 'HISTORIAL', [historial, { ...registro, decision: 'RETIRAR' }]));
});

void test('OH-12 G1 | la clave JWT es obligatoria y requiere 32 bytes como mínimo', () => {
  const previa = process.env.OHANA_JWT_SECRET;
  try {
    delete process.env.OHANA_JWT_SECRET;
    assert.throws(configurarJwt, /OHANA_JWT_SECRET/);
    process.env.OHANA_JWT_SECRET = randomBytes(31).toString('base64');
    assert.throws(configurarJwt, /OHANA_JWT_SECRET/);
    process.env.OHANA_JWT_SECRET = randomBytes(32).toString('base64');
    assert.equal(configurarJwt().secret.length, 32);
  } finally {
    if (previa === undefined) delete process.env.OHANA_JWT_SECRET;
    else process.env.OHANA_JWT_SECRET = previa;
  }
});

void test('OH-12 G1 | JWT válido identifica al actor y rechaza firma, algoritmo, vigencia o claims inválidos', async () => {
  const jwt = new JwtService({ secret: randomBytes(32) });
  const estrategia = new JwtStrategy(jwt);
  const actor = { userId: randomUUID(), institutionId: randomUUID(), role: 'DOCENTE' as const };
  const { token, vence } = await estrategia.emitir(actor);
  assert.deepEqual(await estrategia.verificar(token), actor);
  const payload = jwt.verify<{ exp: number; iat: number }>(token);
  assert.equal(vence.getTime(), payload.exp * 1000);
  const invalido = (valor: string) => assert.rejects(estrategia.verificar(valor),
    (e: unknown) => e instanceof ErrorDominio && e.motivo === 'sesion');
  await invalido(new JwtService({ secret: randomBytes(32) }).sign(payload));
  await invalido(jwt.sign(payload, { algorithm: 'HS384' }));
  await invalido(jwt.sign(payload, { noTimestamp: true }));
  for (const cambio of [
    { exp: payload.iat - 1 }, { exp: undefined }, { exp: payload.exp + 60 },
    { iat: payload.iat + 300 }, { sub: randomUUID() }, { jti: undefined },
    { iss: 'otro' }, { aud: 'otro' }, { userId: undefined }, { institutionId: 'invalido' },
    { role: 'ADMIN' }, { role: undefined }, { extra: 'campo' },
  ]) {
    await invalido(jwt.sign(JSON.parse(JSON.stringify({ ...payload, ...cambio })) as object));
  }
});

void test('OH-12 G2 | rol, finalidad, titular y perfil limitan cada delegación', () => {
  const representante: Adulto = { id: perfil.familiaId, rol: 'REPRESENTANTE' };
  const dece: Adulto = { id: randomUUID(), rol: 'DECE_INCLUSION' };
  const docente: Adulto = { id: randomUUID(), rol: 'DOCENTE' };
  assert.ok(permite(representante, perfil, 'HISTORIAL', [registro]));
  assert.ok(!permite({ ...representante, id: randomUUID() }, perfil, 'HISTORIAL', [registro]));
  const permiso = { ...historial, destinatarioId: dece.id };
  assert.ok(permite(dece, perfil, 'HISTORIAL', [permiso, registro]));
  for (const cambio of [{ autorizanteId: randomUUID() }, { perfilId: randomUUID() }, { version: '1.0.0' }]) {
    assert.ok(!permite(dece, perfil, 'HISTORIAL', [{ ...permiso, ...cambio }, registro]));
  }
  assert.ok(!permite(docente, perfil, 'HISTORIAL', [{ ...permiso, destinatarioId: docente.id }, registro]));
  assert.ok(!permite(dece, perfil, 'INTERVENCION', [{ ...permiso, finalidad: 'INTERVENCION' }, registro]));
});

void test('OH-12 G3 | la última decisión prevalece y una versión anterior no habilita usos nuevos', () => {
  const anterior = { ...registro, version: '1.0.0' };
  assert.ok(!permite(psicologo, perfil, 'HISTORIAL', [anterior]));
  assert.ok(permite(psicologo, perfil, 'HISTORIAL', [historial, anterior]));
  for (const decision of ['RETIRAR', 'RECHAZAR'] as const) {
    assert.ok(!permite(psicologo, perfil, 'HISTORIAL', [{ ...historial, decision }, historial, anterior]));
  }
});

const abcVoz = { antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' };

void test('OH-40 G1 | RAM a cero ante éxito, error, cancelación y plazo, sin escrituras ni transporte externo', async t => {
  const salidas = [
    t.mock.method(fs, 'writeFile'), t.mock.method(fs, 'writeFileSync'), t.mock.method(fs, 'createWriteStream'),
    t.mock.method(fs, 'appendFile'), t.mock.method(fs, 'appendFileSync'), t.mock.method(fsp, 'writeFile'),
    t.mock.method(fsp, 'appendFile'), t.mock.method(globalThis, 'fetch'),
    t.mock.method(console, 'info'), t.mock.method(console, 'error'), t.mock.method(console, 'log'),
  ];
  for (const caso of ['éxito', 'fallo', 'cancelar', 'timeout']) {
    const control = new AbortController();
    const partes = [Buffer.alloc(1024, 37), Buffer.alloc(4096, 42)];
    const vistas: Buffer[] = [];
    const reconocer = (pcm: Buffer) => {
      vistas.push(pcm);
      assert.equal(pcm[0], 37);
      assert.equal(pcm.at(-1), 42);
      if (caso === 'éxito') return Promise.resolve(abcVoz);
      if (caso === 'fallo') throw new Error('No propagar datos');
      if (caso === 'cancelar') {
        control.abort();
        assert.ok(pcm.every(b => b === 0));
      }
      return new Promise<never>(() => undefined);
    };
    const resultado = procesarVoz(Readable.from(partes), { reconocer }, control.signal, 50);
    if (caso === 'éxito') assert.deepEqual(await resultado, abcVoz);
    else await assert.rejects(resultado, { motivo: 'indisponible' });
    assert.equal(vistas.length, 1);
    for (const bloque of [...partes, ...vistas]) assert.ok(bloque.every(b => b === 0));
  }
  const flujo = new PassThrough();
  const parte = Buffer.alloc(500, 87);
  const interrumpido = procesarVoz(flujo, new VozLocal(), new AbortController().signal, 10);
  flujo.write(parte);
  await assert.rejects(interrumpido, { motivo: 'indisponible' });
  for (const evento of ['data', 'end', 'error']) assert.equal(flujo.listenerCount(evento), 0);
  flujo.end();
  assert.ok(parte.every(b => b === 0));
  for (const salida of salidas) assert.equal(salida.mock.callCount(), 0);
});

void test('OH-40 G1 | exceder el límite de PCM pausa la lectura, borra los trozos y retira listeners', async () => {
  const flujo = new PassThrough();
  const limite = Buffer.alloc(256000, 42);
  const exceso = Buffer.alloc(1, 37);
  const resultado = procesarVoz(flujo, new VozLocal(), new AbortController().signal);
  flujo.write(limite);
  flujo.write(exceso);
  await assert.rejects(resultado, { motivo: 'exceso' });
  assert.ok(flujo.isPaused());
  assert.ok(limite.every(b => b === 0) && exceso.every(b => b === 0));
  for (const evento of ['data', 'end', 'error']) assert.equal(flujo.listenerCount(evento), 0);
  flujo.destroy();
});

void test('OH-41 y OH-42 | el modo libre solo acepta texto revisable y limpia el audio incluso ante salida inválida', async t => {
  assert.deepEqual(consultaVoz.parse({}), {});
  assert.deepEqual(consultaVoz.parse({ modo: 'libre' }), { modo: 'libre' });
  assert.ok(!consultaVoz.safeParse({ modo: 'libre', guardar: true }).success);
  const salidas = [
    t.mock.method(fs, 'writeFile'), t.mock.method(fs, 'writeFileSync'), t.mock.method(fs, 'createWriteStream'),
    t.mock.method(fsp, 'writeFile'), t.mock.method(globalThis, 'fetch'), t.mock.method(console, 'log'),
  ];
  const dictar = async (resultado: unknown, valido = false) => {
    const fuente = new PassThrough();
    const parte = Buffer.alloc(1600, 42);
    const capturas: Buffer[] = [];
    const reconocer = (pcm: Buffer, _cancelacion: AbortSignal, modo?: 'libre') => {
      assert.equal(modo, 'libre');
      capturas.push(pcm);
      return Promise.resolve(resultado);
    };
    const lectura = procesarVoz(fuente, { reconocer }, new AbortController().signal, 1000, 'libre');
    fuente.end(parte);
    if (valido) assert.deepEqual(await lectura, { texto: 'Levantó la mano.' });
    else await assert.rejects(lectura, { motivo: 'riesgo' });
    assert.equal(capturas.length, 1);
    for (const bloque of [parte, ...capturas]) assert.ok(bloque.every(b => b === 0));
    for (const evento of ['data', 'end', 'error']) assert.equal(fuente.listenerCount(evento), 0);
  };
  await dictar({ texto: ' Levantó la mano. ' }, true);
  for (const invalido of [abcVoz, null, { texto: '  ' }, { texto: 'x'.repeat(2001) }, { texto: 'a\0b' },
    { texto: 'Reservado', audio: 'PCM' }]) await dictar(invalido);
  for (const salida of salidas) assert.equal(salida.mock.callCount(), 0);
});

void test('OH-42 | intenciones de aula y consultas que requieren aclaración', () => {
  for (const [tema, ejemplos] of Object.entries({
    MALESTAR: ['¿Qué hago si llora?', 'se frustra', 'llora en clase', 'bloqueo', 'frustración'],
    TRANSICIONES: ['cuando cambiamos de actividad', 'cambio de clase', 'pasar a otra tarea'],
    AMBIENTE: ['sobrecarga auditiva', 'mucho ruido', 'se cubre los oídos'],
    TIEMPOS: ['esperar en fila', 'turnos'],
    PAUSA: ['necesita una pausa', 'pide espacio', 'descansar'],
  })) {
    for (const pregunta of ejemplos) assert.equal(temaDeAula(pregunta), tema, pregunta);
  }
  assert.equal(temaDeAula('¿Cómo le enseño a sumar?'), undefined);
});

void test('OH-19 y OH-42 | la observación y la aprobación exigen texto acotado y rechazan metadatos de servidor', () => {
  const campos = { objetivo: 'Participar', estrategia: 'Mostrar', evaluacion: 'Observar', apoyo: 'Pausa' };
  const ficha = { expedienteId: randomUUID(), grado: 1, aprobado: true, campos };
  assert.deepEqual(validacionDiac.parse(ficha), ficha);
  assert.deepEqual(observacion.parse({ texto: ' Pidió ayuda. ' }), { texto: 'Pidió ayuda.' });
  assert.ok(observacion.safeParse({ texto: 'a'.repeat(2000) }).success);
  for (const texto of [' ', 'a'.repeat(2001), 'a\0b']) {
    assert.ok(!observacion.safeParse({ texto }).success);
    assert.ok(!validacionDiac.safeParse({ ...ficha, campos: { ...campos, objetivo: texto } }).success);
  }
  for (const extra of [{ autorId: randomUUID() }, { ninoId: perfil.id }, { institution_id: randomUUID() }]) {
    assert.ok(!observacion.safeParse({ texto: 'Pausa', ...extra }).success);
  }
  for (const extra of [{ aprobado: false }, { estado: 'VALIDADO_DECE' }, { version: 1 }, { campos: { ...campos, notas: 'x' } }]) {
    assert.ok(!validacionDiac.safeParse({ ...ficha, ...extra }).success);
  }
});

void test('OH-40 G2 | el chat no admite contexto, identificadores ni historial del cliente', () => {
  const consulta = '¿Cómo anticipar una transición?';
  assert.equal(temaDeAula(consulta), 'TRANSICIONES');
  assert.equal(temaDeAula('¿Y el turno?'), 'TIEMPOS');
  assert.equal(temaDeAula('¿Qué hago?'), undefined);
  for (const extra of [{ student_id: randomUUID() }, { historial: [] }, { contexto: consulta }, { rol: 'DOCENTE' }]) {
    assert.ok(!chat.safeParse({ consulta, ...extra }).success);
  }
  for (const texto of ['   ', 'x'.repeat(501)]) assert.ok(!chat.safeParse({ consulta: texto }).success);
});

void test('OH-40 G3 | el DTO limita grado y la edición de un DIAC nunca aprueba el siguiente', () => {
  const expedienteId = randomUUID();
  const base = prepararBorrador('TIEMPOS', 'AULA', { ajuste: 'TURNO_VISIBLE' });
  for (const grado of [1, 2, 3] as const) {
    assert.ok(diac.safeParse({ grado, expedienteId }).success);
    const actual = prepararDiac(grado, base, false);
    actual.campos.apoyo = 'Cambio en el cliente';
    const siguiente = prepararDiac(grado, base, true);
    assert.notEqual(siguiente.campos.apoyo, actual.campos.apoyo);
    assert.equal(siguiente.aprobado, false);
    assert.equal(siguiente.requiereValidacionHumana, true);
  }
  for (const grado of [0, 4, 2.5, '1', true]) assert.ok(!diac.safeParse({ expedienteId, grado }).success);
});

void test('OH-40 G4 | las tres selecciones bastan sin audio, IA o valoración', () => {
  assert.deepEqual(tresToques.parse(abcVoz), abcVoz);
  for (const extra of [{ audio: [] }, { aprobado: true }, { perfilId: randomUUID() }, { efectividad: 'OTRA' }]) {
    assert.ok(!tresToques.safeParse({ ...abcVoz, ...extra }).success);
  }
});
