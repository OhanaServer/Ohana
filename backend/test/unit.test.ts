import { test } from 'node:test';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import {
  analisis, chat, cierre, consultaAuditoria, consultaVoz, diac, nuevoPerfil, observacion, seleccion,
  supresionArco, tresToques, validacionDiac, valoracion,
} from '../src/dtos/requests';
import type { Adulto, Consentimiento, Recurso } from '../src/entities/domain';
import { CrisisService, priorizar } from '../src/services/crisis.service';
import { aviso, avisoAnalisis, avisoAnalisisExterno, permite, permiteAnalisis, type PerfilesService } from '../src/services/perfiles.service';
import { anonimizar } from '../src/services/anonimizacion';
import { prepararBorrador, prepararDiac } from '../src/services/borrador';
import { AnalisisService, consultarMotor, temaDeAula } from '../src/services/analisis.service';
import { procesarVoz } from '../src/services/voz.service';
import { VozLocal } from '../src/repositories/voz.local';
import {
  configurarGemini, GeminiApiAdapter, parsearTimeoutGemini, proveedorIA,
} from '../src/repositories/gemini-api.adapter';
import { MotorPedagogicoLocal } from '../src/repositories/motor-pedagogico.local';
import { randomBytes, randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { configurarJwt, JwtStrategy } from '../src/auth/jwt.strategy';
import { deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { ErrorDominio } from '../src/entities/errores';
import { configurarMinio, firmarSolicitudS3, MinioS3Adapter, validarClaveOpaca } from '../src/repositories/minio-s3.adapter';
import { decodificarBase64Estricto, DocumentosService, validarContenidoDocumento } from '../src/services/documentos.service';
import type {
  ArcoRepository, AuditoriaPort, CrisisRepository, DocumentosRepository, MotorConfigurado,
  PerfilesRepository, Repositorios, Transacciones,
} from '../src/ports/output';
import { ArcoService } from '../src/services/arco.service';
import { ErroresHttp, LimitadorAuditoriaError } from '../src/controllers/errores';
import { registrarAuditoriaSeguro } from '../src/controllers/http';
import { sembrarDemo, validarEntornoSemilla } from '../src/seed';
import { leerFilasImportacion, type MapeadorColumnas } from '../src/repositories/importacion-parser';
import { evaluarImportacion } from '../src/services/importaciones.service';
import { validarZipXlsx } from '../src/services/zip-validator';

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

void test('OH-43 | perfiles importados con familiaId null fallan cerrado en consentimientos', () => {
  const sinTitular = { ...perfil, familiaId: null };
  const dece: Adulto = { id: randomUUID(), rol: 'DECE_INCLUSION' };
  const familia: Adulto = { id: randomUUID(), rol: 'FAMILIA' };
  assert.ok(!permite(dece, sinTitular, 'HISTORIAL', [registro]));
  assert.ok(!permite(psicologo, sinTitular, 'HISTORIAL', [historial, registro]));
  assert.ok(!permite(familia, sinTitular, 'INTERVENCION', []));
  assert.ok(!permiteAnalisis(psicologo, sinTitular, [historial, registro], 'ANALISIS_LOCAL'));
});

void test('OH-77 CA-01/02 | permiso, PUT, bloqueo y revalidación en orden. Compensa también el error de registro', async () => {
  const actor: Adulto = { rol: 'DECE_INCLUSION', id: randomUUID() };
  const datos = { studentId: perfil.id, contentType: 'text/csv' as const, contenidoBase64: 'YSxiCg==' };
  const pasos: string[] = [];
  const clave = 'clave-de-prueba';
  const fallo = new Error('Fallo simulado de escritura');
  let vigente = false;
  let retirar = false;
  let intentos = 0;
  const documentos: DocumentosRepository = {
    historialVigente: () => { pasos.push('HISTORIAL'); return Promise.resolve(vigente); },
    tomarCargaVencida: () => Promise.resolve(undefined),
    reservarCarga: () => { pasos.push('reserva'); return Promise.resolve(clave); },
    tomarCarga: key => { assert.equal(key, clave); return Promise.resolve(true); },
    registrar: () => { pasos.push('INSERT'); return Promise.reject(fallo); },
    buscar: () => assert.fail('No corresponde buscar'),
    listar: () => assert.fail('No corresponde listar'),
  };
  const perfiles: Pick<Repositorios['perfiles'], 'bloquear'> = {
    bloquear: () => { pasos.push('bloqueo'); return Promise.resolve(perfil); },
  };
  const db: Transacciones = { ejecutar: fn => fn({ documentos, perfiles } as Repositorios) };
  const servicio = new DocumentosService(db, {
    guardar: key => {
      assert.equal(key, clave);
      pasos.push('PUT');
      if (retirar) vigente = false;
      return Promise.resolve();
    },
    eliminar: key => {
      assert.equal(key, clave);
      pasos.push('DELETE');
      return ++intentos === 1 ? Promise.reject(new Error('Corte temporal')) : Promise.resolve();
    },
    leer: () => assert.fail('No corresponde descargar'),
  });
  await assert.rejects(servicio.subir({ ...actor, rol: 'DOCENTE' }, datos), { motivo: 'permiso' });
  assert.deepEqual(pasos, []);
  await assert.rejects(servicio.subir(actor, datos), { motivo: 'permiso' });
  assert.deepEqual(pasos.splice(0), ['HISTORIAL']);
  vigente = retirar = true;
  await assert.rejects(servicio.subir(actor, datos), { motivo: 'permiso' });
  const inicio = ['HISTORIAL', 'reserva', 'PUT', 'bloqueo', 'HISTORIAL'];
  assert.deepEqual(pasos.splice(0), [...inicio, 'DELETE', 'DELETE']);
  vigente = true;
  retirar = false;
  await assert.rejects(servicio.subir(actor, datos), fallo);
  assert.deepEqual(pasos, [...inicio, 'INSERT', 'DELETE']);
});

void test('OH-43 | validacion de documentos permite PDF/CSV/XLSX y bloquea audio, video y exceso de tamano', async () => {
  const pdf = Buffer.from('%PDF-1.4\n%ohana\n%%EOF\n', 'ascii');
  const csv = Buffer.from('claveExterna,alias,edad,cursoNombre\nEST-1,Sol,5,Inicial 2\n', 'utf8');
  const wb = new ExcelJS.Workbook();
  const hoja = wb.addWorksheet('Estudiantes');
  hoja.addRow(['claveExterna', 'alias', 'edad', 'cursoNombre']);
  hoja.addRow(['EST-1', 'Sol', 5, 'Inicial 2']);
  const xlsx = Buffer.from(await wb.xlsx.writeBuffer());

  assert.doesNotThrow(() => validarContenidoDocumento(pdf, 'application/pdf'));
  assert.throws(() => validarContenidoDocumento(Buffer.from('%PDF-', 'ascii'), 'application/pdf'), { motivo: 'datos' });
  assert.throws(() => validarContenidoDocumento(Buffer.from('%PDF-1.4\ntruncado', 'ascii'), 'application/pdf'),
    { motivo: 'datos' });
  assert.doesNotThrow(() => validarContenidoDocumento(csv, 'text/csv'));
  assert.doesNotThrow(() => validarContenidoDocumento(xlsx,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));

  const firmasProhibidas = [
    Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'binary'),
    Buffer.from([0xff, 0xfb, 0x90, 0x00]),
    Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'ascii'),
    Buffer.from('fLaC\x00\x00\x00\x22', 'ascii'),
    Buffer.from('OggS\x00\x02\x00\x00', 'ascii'),
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00]),
    Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
  ];
  for (const audio of firmasProhibidas) {
    assert.throws(() => validarContenidoDocumento(audio, 'application/pdf'), { motivo: 'datos' });
    assert.throws(() => validarContenidoDocumento(audio, 'text/csv'), { motivo: 'datos' });
    assert.throws(() => validarContenidoDocumento(audio,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), { motivo: 'datos' });
  }
  assert.throws(() => validarContenidoDocumento(pdf, 'text/csv'), { motivo: 'datos' });
  assert.throws(() => validarContenidoDocumento(Buffer.from('PK\x03\x04not-xlsx', 'ascii'),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), { motivo: 'datos' });
  assert.throws(() => decodificarBase64Estricto('no-es-base64!'), { motivo: 'datos' });
  assert.throws(() => decodificarBase64Estricto(Buffer.alloc(5 * 1024 * 1024 + 1, 0x41).toString('base64')),
    { status: 413 });
});

void test('OH-43 | firma AWS SigV4 y validacion de claves opacas de MinIO', () => {
  const inst = randomUUID().toLowerCase();
  const doc = randomUUID().toLowerCase();
  const clave = `inst/${inst}/${doc}`;
  assert.doesNotThrow(() => validarClaveOpaca(clave));
  for (const invalida of [
    `inst/${inst}/../otro`,
    `inst/${inst}/informe-juan.pdf`,
    `${inst}/${doc}`,
    'public/archivo.pdf',
  ]) {
    assert.throws(() => validarClaveOpaca(invalida), { motivo: 'datos' });
  }
  const headers = firmarSolicitudS3({
    method: 'PUT',
    url: new URL(`http://127.0.0.1:9000/ohana-private-docs/${clave}`),
    region: 'us-east-1',
    accessKey: 'ohana_test_key',
    secretKey: 'ohana_test_secret',
    body: Buffer.from('%PDF-1.4\n', 'ascii'),
    extraHeaders: { 'Content-Type': 'application/pdf' },
    ahora: new Date('2026-12-30T08:00:00.000Z'),
  });
  assert.equal(headers['x-amz-date'], '20261230T080000Z');
  assert.match(headers['x-amz-content-sha256'] ?? '', /^[0-9a-f]{64}$/);
  assert.match(headers.Authorization ?? '',
    /^AWS4-HMAC-SHA256 Credential=ohana_test_key\/20261230\/us-east-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
});

void test('OH-43 | parser CSV/XLSX, mapeador desacoplado y evaluacion sin escritura', async () => {
  const csv = Buffer.from(
    '\uFEFFclaveExterna;alias;edad;cursoNombre\n'
    + 'EST-001;Sol;6;Inicial 2\n'
    + 'EST-001;Luna;7;Inicial 2\n'
    + 'EST-002;Rio;20;Grado Inventado\n'
    + 'EST-003;Mar;8;Inicial 2\n',
    'utf8',
  );
  const filasCsv = await leerFilasImportacion(csv, 'CSV');
  assert.equal(filasCsv.length, 4);

  const evaluacion = await evaluarImportacion(filasCsv, {
    cursosPorNombre: () => Promise.resolve(new Map([['inicial 2', randomUUID()]])),
    clavesExistentes: () => Promise.resolve(new Set(['EST-003'])),
    familiasExistentes: () => Promise.resolve(new Set()),
  });
  assert.equal(evaluacion.vistaPrevia.totalFilas, 4);
  assert.equal(evaluacion.vistaPrevia.validas, 1);
  assert.equal(evaluacion.vistaPrevia.invalidas, 3);
  assert.equal(evaluacion.vistaPrevia.duplicadasEnArchivo, 1);
  assert.equal(evaluacion.vistaPrevia.yaRegistradas, 1);
  assert.deepEqual(
    evaluacion.vistaPrevia.errores.map(e => `${e.fila}:${e.codigo}`).sort(),
    ['3:DUPLICADA_EN_ARCHIVO', '4:CURSO_INVALIDO', '4:EDAD_INVALIDA', '5:YA_REGISTRADA'],
  );

  // Mapeador alternativo demostrando que cambiar el formato del Excel real no toca el motor.
  const mapeadorEscuela: MapeadorColumnas = {
    columnasRequeridas: ['codigo', 'nombrecorto', 'anos', 'paralelo'],
    columnasOpcionales: [],
    mapear: (fila, cruda) => ({
      fila,
      claveExterna: cruda.codigo ?? '',
      alias: cruda.nombrecorto ?? '',
      edadTexto: cruda.anos ?? '',
      cursoNombre: cruda.paralelo ?? '',
      familiaIdTexto: '',
    }),
  };
  const wb = new ExcelJS.Workbook();
  const hoja = wb.addWorksheet('Nomina');
  hoja.addRow(['Código', 'Nombre Corto', 'Años', 'Paralelo']);
  hoja.addRow(['ESC-9', 'Cielo', 9, '3ro EGB']);
  const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
  const filasXlsx = await leerFilasImportacion(xlsxBuf, 'XLSX', mapeadorEscuela);
  assert.deepEqual(filasXlsx, [{
    fila: 2, claveExterna: 'ESC-9', alias: 'Cielo', edadTexto: '9', cursoNombre: '3ro EGB', familiaIdTexto: '',
  }]);
});

function construirZipPrueba(
  entradas: Array<{ nombre: string; datos: Buffer; metodo?: 0 | 8; tamanoFalso?: number }>,
): Buffer {
  const locales: Buffer[] = [];
  const centrales: Buffer[] = [];
  let offset = 0;

  for (const entrada of entradas) {
    const nombreBuf = Buffer.from(entrada.nombre, 'utf8');
    const metodo = entrada.metodo ?? 8;
    const cuerpo = metodo === 8 ? deflateRawSync(entrada.datos) : entrada.datos;
    const tamanoDeclarado = entrada.tamanoFalso ?? entrada.datos.length;

    const lfh = Buffer.alloc(30 + nombreBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(metodo, 8);
    lfh.writeUInt32LE(cuerpo.length, 18);
    lfh.writeUInt32LE(tamanoDeclarado, 22);
    lfh.writeUInt16LE(nombreBuf.length, 26);
    nombreBuf.copy(lfh, 30);

    const cdh = Buffer.alloc(46 + nombreBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(metodo, 10);
    cdh.writeUInt32LE(cuerpo.length, 20);
    cdh.writeUInt32LE(tamanoDeclarado, 24);
    cdh.writeUInt16LE(nombreBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    nombreBuf.copy(cdh, 46);

    locales.push(lfh, cuerpo);
    centrales.push(cdh);
    offset += lfh.length + cuerpo.length;
  }

  const cdBuf = Buffer.concat(centrales);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entradas.length, 8);
  eocd.writeUInt16LE(entradas.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locales, cdBuf, eocd]);
}

void test('OH-43 | validador ZIP bloquea zip bombs reales, cabeceras falsas, traversal, macros y audio embebido', () => {
  const xmlMin = Buffer.from('<ok/>', 'utf8');
  const valido = construirZipPrueba([
    { nombre: '[Content_Types].xml', datos: xmlMin },
    { nombre: 'xl/workbook.xml', datos: xmlMin },
  ]);
  assert.doesNotThrow(() => validarZipXlsx(valido));

  // Zip bomb: 16 MiB de ceros comprimidos en pocos KiB (excede el tope por entrada de 15 MiB).
  const bomba = construirZipPrueba([
    { nombre: '[Content_Types].xml', datos: xmlMin },
    { nombre: 'xl/workbook.xml', datos: Buffer.alloc(16 * 1024 * 1024, 0) },
  ]);
  assert.throws(() => validarZipXlsx(bomba), { motivo: 'datos' });

  // Cabecera falsificada: declara 5 bytes pero infla 200 KiB.
  const falsa = construirZipPrueba([
    { nombre: '[Content_Types].xml', datos: xmlMin },
    { nombre: 'xl/workbook.xml', datos: Buffer.alloc(200 * 1024, 0x41), tamanoFalso: 5 },
  ]);
  assert.throws(() => validarZipXlsx(falsa), { motivo: 'datos' });

  // Razón de compresión anómala (>100:1) con entrada >100 KiB.
  const ratioAlto = construirZipPrueba([
    { nombre: '[Content_Types].xml', datos: xmlMin },
    { nombre: 'xl/workbook.xml', datos: Buffer.alloc(512 * 1024, 0) },
  ]);
  assert.throws(() => validarZipXlsx(ratioAlto), { motivo: 'datos' });

  // Falta xl/workbook.xml, contiene traversal, macro o audio embebido.
  for (const zipInvalido of [
    construirZipPrueba([{ nombre: '[Content_Types].xml', datos: xmlMin }, { nombre: 'otro.xml', datos: xmlMin }]),
    construirZipPrueba([
      { nombre: '[Content_Types].xml', datos: xmlMin },
      { nombre: 'xl/workbook.xml', datos: xmlMin },
      { nombre: '../escape.xml', datos: xmlMin },
    ]),
    construirZipPrueba([
      { nombre: '[Content_Types].xml', datos: xmlMin },
      { nombre: 'xl/workbook.xml', datos: xmlMin },
      { nombre: 'xl/vbaProject.bin', datos: xmlMin },
    ]),
    construirZipPrueba([
      { nombre: '[Content_Types].xml', datos: xmlMin },
      { nombre: 'xl/workbook.xml', datos: xmlMin },
      { nombre: 'xl/media/grabacion.mp3', datos: xmlMin },
    ]),
  ]) {
    assert.throws(() => validarZipXlsx(zipInvalido), { motivo: 'datos' });
  }

  // Políglota ZIP: altera flags en el Local File Header para que no coincida con el Central Directory Header.
  const poliglotaFlags = Buffer.from(valido);
  poliglotaFlags.writeUInt16LE(0x0002, 6);
  assert.throws(() => validarZipXlsx(poliglotaFlags), { motivo: 'datos' });

  // Políglota ZIP: altera un carácter del nombre en el Local File Header.
  const poliglotaNombre = Buffer.from(valido);
  poliglotaNombre[30] = 0x58; // 'X'
  assert.throws(() => validarZipXlsx(poliglotaNombre), { motivo: 'datos' });
});

void test('OH-43 | MinioS3Adapter exige credenciales dedicadas y acota tamano al descargar', async () => {
  const sinDedicadas = configurarMinio({
    MINIO_ROOT_USER: 'admin',
    MINIO_ROOT_PASSWORD: 'admin-password',
  });
  assert.equal(sinDedicadas.accessKey, '');
  assert.equal(sinDedicadas.secretKey, '');

  const exceso = Buffer.alloc(5 * 1024 * 1024 + 10, 0x20);
  let modo: 'content-length' | 'chunked' = 'content-length';
  const srv = createServer((_req, res) => {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/pdf');
    if (modo === 'content-length') {
      res.setHeader('Content-Length', String(exceso.length));
      res.end(exceso);
    } else {
      res.write(exceso.subarray(0, 3 * 1024 * 1024));
      res.end(exceso.subarray(3 * 1024 * 1024));
    }
  });
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  try {
    const addr = srv.address();
    assert.ok(addr && typeof addr !== 'string');
    const adapter = new MinioS3Adapter({
      endpoint: '127.0.0.1', port: addr.port, useSsl: false,
      accessKey: 'app-key', secretKey: 'app-secret',
      bucket: 'ohana-private-docs', region: 'us-east-1', timeoutMs: 5000, sseS3: false,
    });
    const clave = `inst/${randomUUID().toLowerCase()}/${randomUUID().toLowerCase()}`;
    modo = 'content-length';
    await assert.rejects(adapter.leer(clave), { motivo: 'indisponible' });
    modo = 'chunked';
    await assert.rejects(adapter.leer(clave), { motivo: 'indisponible' });
  } finally {
    srv.close();
    await once(srv, 'close');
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

void test('OH-45 | DTOs ARCO/auditoría, ArcoService, cola MinIO, limitador, guardia seed y auditoría segura', async () => {
  // DTOs estrictos.
  assert.deepEqual(supresionArco.parse({ confirmacion: 'SUPRIMIR' }), { confirmacion: 'SUPRIMIR' });
  for (const invalido of [{}, { confirmacion: 'BORRAR' }, { confirmacion: 'SUPRIMIR', extra: 1 }]) {
    assert.equal(supresionArco.safeParse(invalido).success, false);
  }
  const ref = randomUUID();
  assert.deepEqual(consultaAuditoria.parse({ limite: '10', desde: '0', referencia: ref }), {
    limite: '10', desde: '0', referencia: ref,
  });
  assert.equal(consultaAuditoria.safeParse({ referencia: 'no-uuid' }).success, false);

  // ArcoService exige titular, limpia MinIO vía puerto, encola si falla y audita COMPLETADO o PARCIAL sin PII.
  const titular: Adulto = { id: randomUUID(), rol: 'REPRESENTANTE' };
  const otroTitular: Adulto = { id: randomUUID(), rol: 'FAMILIA' };
  const dece: Adulto = { id: randomUUID(), rol: 'DECE_INCLUSION' };
  const eliminacionesStorage: string[] = [];
  const encolados: string[] = [];
  const eventosAuditoria: { accion: string; resultado: string; referenciaAuditoria?: string; actor?: Adulto }[] = [];
  let fallarStorage = false;
  let fallarEncolado = false;
  let fallarAuditoria = false;
  const fakeArco: ArcoRepository = {
    suprimirPerfil: () => Promise.resolve({
      objectKeys: ['inst/a/1'],
      eliminados: {
        diacValidaciones: 1, expedientesClinicos: 1, pautasAula: 1, observacionesAula: 1,
        episodiosAbc: 3, documentos: 1, importacionesMapa: 0, consentimientos: 4, perfiles: 1,
      },
    }),
    encolarLimpiezaMinio: (clave: string) => {
      if (fallarEncolado) return Promise.reject(new Error('queue down'));
      encolados.push(clave);
      return Promise.resolve();
    },
  };
  const fakeDb: Transacciones = {
    ejecutar: op => op({
      perfiles: { bloquear: (id: string) => Promise.resolve({ id, familiaId: titular.id, alias: 'Sol', edad: 5 }) },
      arco: fakeArco,
    } as unknown as Repositorios),
  };
  const fakeStorage = {
    guardar: () => Promise.resolve(),
    leer: () => Promise.resolve(undefined),
    eliminar: (clave: string) => {
      if (fallarStorage) return Promise.reject(new Error('minio down'));
      eliminacionesStorage.push(clave);
      return Promise.resolve();
    },
  };
  const fakeAuditoria: AuditoriaPort = {
    registrar: entrada => {
      if (fallarAuditoria) return Promise.reject(new Error('audit down'));
      eventosAuditoria.push(entrada);
      return Promise.resolve(ref);
    },
    listar: () => Promise.resolve([]),
  };
  const svc = new ArcoService(fakeDb, fakeStorage, fakeAuditoria);
  await assert.rejects(svc.suprimir(dece, perfil.id), { motivo: 'permiso' });
  await assert.rejects(svc.suprimir(otroTitular, perfil.id), { motivo: 'permiso' });
  assert.throws(() => svc.listarAuditoria(titular, { limite: 10, desde: 0 }), { motivo: 'permiso' });

  const ok = await svc.suprimir(titular, perfil.id);
  assert.equal(ok.suprimido, true);
  assert.equal(ok.referenciaAuditoria, eventosAuditoria[0]?.referenciaAuditoria);
  assert.equal(ok.eliminados.objetosMinio, 1);
  assert.deepEqual(eliminacionesStorage, ['inst/a/1']);
  assert.equal(eventosAuditoria[0]?.resultado, 'COMPLETADO');

  // Si falla storage.eliminar(), encola el objectKey opaco y emite advertencia con objectKey.
  fallarStorage = true;
  const warnings: unknown[] = [];
  const warnOrig = console.warn;
  console.warn = (msg: unknown) => { warnings.push(msg); };
  try {
    const parcial = await svc.suprimir(titular, perfil.id);
    assert.equal(parcial.eliminados.objetosMinio, 0);
    assert.equal(eventosAuditoria[1]?.resultado, 'PARCIAL');
    assert.deepEqual(encolados, ['inst/a/1']);
    assert.deepEqual(warnings.at(-1), { evento: 'ARCO_MINIO_LIMPIEZA_PENDIENTE', objectKey: 'inst/a/1' });

    // Si también falla el encolado y la auditoría posterior, completa con PARCIAL y conserva objectKey en log.
    fallarEncolado = true;
    fallarAuditoria = true;
    const respaldo = await svc.suprimir(titular, perfil.id);
    assert.equal(respaldo.suprimido, true);
    assert.equal(respaldo.eliminados.objetosMinio, 0);
    assert.ok(warnings.some(w =>
      typeof w === 'object' && w !== null && 'evento' in w && w.evento === 'ARCO_MINIO_LIMPIEZA_PENDIENTE'
      && 'objectKey' in w && w.objectKey === 'inst/a/1'));
    assert.ok(warnings.some(w =>
      typeof w === 'object' && w !== null && 'evento' in w && w.evento === 'AUDITORIA_ERROR'
      && 'accion' in w && w.accion === 'SUPRESION_ARCO'));

    // registrarAuditoriaSeguro aísla fallos de auditoría sin lanzar excepción ni filtrar PII.
    const resSeguro = await registrarAuditoriaSeguro(fakeAuditoria, {
      accion: 'ACCESO_HISTORIAL', resultado: 'PERMITIDO', actor: dece,
    });
    assert.equal(resSeguro, undefined);
    assert.deepEqual(warnings.at(-1), {
      evento: 'AUDITORIA_ERROR', accion: 'ACCESO_HISTORIAL', resultado: 'PERMITIDO',
    });
  } finally {
    console.warn = warnOrig;
  }

  // Guardia de producción en seed.ts.
  assert.throws(() => validarEntornoSemilla({ NODE_ENV: 'production' }), /OHANA_ALLOW_DEMO_SEED/);
  assert.throws(() => validarEntornoSemilla({ NODE_ENV: 'production', OHANA_ALLOW_DEMO_SEED: 'false' }), /OHANA_ALLOW_DEMO_SEED/);
  assert.doesNotThrow(() => validarEntornoSemilla({ NODE_ENV: 'production', OHANA_ALLOW_DEMO_SEED: 'true' }));
  assert.doesNotThrow(() => validarEntornoSemilla({ NODE_ENV: 'test' }));
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAllowSeed = process.env.OHANA_ALLOW_DEMO_SEED;
  process.env.NODE_ENV = 'production';
  delete process.env.OHANA_ALLOW_DEMO_SEED;
  try {
    await assert.rejects(() => sembrarDemo('postgres://invalid'), /OHANA_ALLOW_DEMO_SEED/);
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
    if (prevAllowSeed === undefined) delete process.env.OHANA_ALLOW_DEMO_SEED; else process.env.OHANA_ALLOW_DEMO_SEED = prevAllowSeed;
  }

  // LimitadorAuditoriaError + ErroresHttp ante ráfagas 401/403 y fallo de escritura.
  const limitador = new LimitadorAuditoriaError(1000, 2, 1);
  assert.equal(limitador.admitir(100), true);
  assert.equal(limitador.admitir(101), false); // enVuelo >= maxEnVuelo
  limitador.liberar();
  assert.equal(limitador.admitir(200), true);
  limitador.liberar();
  assert.equal(limitador.admitir(300), false); // conteoVentana >= maxPorVentana
  assert.equal(limitador.admitir(1100), true); // nueva ventana
  limitador.liberar();

  let intentosRegistro = 0;
  const audError = {
    registrar: () => {
      intentosRegistro++;
      return Promise.reject(new Error('pool saturated'));
    },
    listar: () => Promise.resolve([]),
  };
  const motorFake: MotorConfigurado = {
    finalidad: 'ANALISIS_LOCAL', timeoutMs: 1000, analizar: () => Promise.resolve({}),
  };
  const limitadorHttp = new LimitadorAuditoriaError(1000, 1, 1);
  const filtro = new ErroresHttp(motorFake, () => false, audError, limitadorHttp);
  const ejecutarFiltro = async () => {
    let statusCode = 0;
    let body = '';
    const res = {
      headersSent: false,
      setHeader: () => undefined,
      end: (chunk?: string) => { body = chunk ?? ''; },
      set statusCode(val: number) { statusCode = val; },
      get statusCode() { return statusCode; },
    };
    const req = { method: 'GET', url: '/api/v1/ninos/' + perfil.id + '/historial' };
    const host = {
      switchToHttp: () => ({
        getResponse: () => res,
        getRequest: () => req,
      }),
    };
    await filtro.catch(new ErrorDominio('sesion'), host as never);
    return { statusCode, body };
  };
  const warnHttp: unknown[] = [];
  console.warn = (msg: unknown) => { warnHttp.push(msg); };
  try {
    const r1 = await ejecutarFiltro();
    const r2 = await ejecutarFiltro();
    assert.equal(r1.statusCode, 401);
    assert.equal(r2.statusCode, 401);
    assert.equal(intentosRegistro, 1);
    assert.equal((JSON.parse(r1.body) as { code: string }).code, 'NO_AUTENTICADO');
    assert.equal((JSON.parse(r2.body) as { code: string }).code, 'NO_AUTENTICADO');
    assert.ok(warnHttp.some(w => typeof w === 'object' && w !== null && 'evento' in w && w.evento === 'AUDITORIA_ERROR'));
    assert.ok(warnHttp.some(w => typeof w === 'object' && w !== null && 'evento' in w && w.evento === 'AUDITORIA_RECHAZO_OMITIDA'));
  } finally {
    console.warn = warnOrig;
  }

  // Arquitectura: cero imports de infraestructura en los nuevos servicio y controlador.
  const raiz = path.resolve(__dirname, '../..');
  for (const rel of ['src/services/arco.service.ts', 'src/controllers/arco.controller.ts']) {
    const src = fs.readFileSync(path.join(raiz, rel), 'utf8');
    assert.doesNotMatch(src, /from\s+['"]\.{1,2}\/repositories\//);
    assert.doesNotMatch(src, /from\s+['"](?:pg|exceljs|koffi|mespeak)['"]/);
    assert.doesNotMatch(src, /\bfetch\s*\(/);
  }
  // Pureza SQL de la migración 012.
  const sql012 = fs.readFileSync(path.join(raiz, 'migrations/012_audit_logs_arco.sql'), 'utf8')
    .replace(/--.*$/gm, '');
  assert.doesNotMatch(sql012, /\bCREATE\s+TRIGGER\b/i);
  assert.doesNotMatch(sql012, /\bCREATE\s+(?:OR\s+REPLACE\s+)?PROCEDURE\b/i);
  assert.doesNotMatch(sql012, /\bLANGUAGE\s+plpgsql\b/i);
  assert.doesNotMatch(sql012, /\bSECURITY\s+DEFINER\b/i);
});

void test('OH-31 CA-02 | dominio ABC y respaldo local operan con adaptador de prueba simulando Gemini caído', async () => {
  let llamadasExternas = 0;
  let modoExterno: 'caido503' | 'timeout' = 'caido503';
  const externoCaido: MotorConfigurado = {
    finalidad: 'ANALISIS_EXTERNO_IA',
    timeoutMs: 40,
    analizar: (_categoria, cancelacion) => {
      llamadasExternas++;
      if (modoExterno === 'caido503') return Promise.reject(new ErrorDominio('indisponible'));
      return new Promise<never>((_resolve, reject) => {
        cancelacion.addEventListener('abort', () => reject(new ErrorDominio('indisponible')), { once: true });
      });
    },
  };
  const local = new MotorPedagogicoLocal();
  const crisisRepoDouble: Pick<CrisisRepository, 'antecedentesRecientes' | 'registrar' | 'reenviado' | 'conteos' | 'reporteBasico'> = {
    antecedentesRecientes: () => Promise.resolve([{ antecedente: 'RUIDO' }, { antecedente: 'RUIDO' }, { antecedente: 'RUIDO' }]),
    registrar: (perfilId, autorId, abc, recurso) => Promise.resolve({
      ...abc, perfilId, id: randomUUID(), autorId, momento: new Date(),
      tecnica: recurso.tecnica, video: recurso.video, efectividad: null, valoradaEn: null, cerradoEn: null,
    }),
    reenviado: () => Promise.resolve(undefined),
    conteos: () => Promise.resolve([]),
    reporteBasico: () => Promise.resolve({ total: 3, si: 1, parcial: 1, no: 0, sinValoracion: 1 }),
  };
  const perfilesRepoDouble: Pick<PerfilesRepository, 'tieneExpediente' | 'pautas'> = {
    tieneExpediente: () => Promise.resolve(true),
    pautas: () => Promise.resolve([]),
  };
  const perfilesDouble = {
    conPermisoAnalisis: <T>(_adulto: Adulto, _id: string, fn: (repo: CrisisRepository, perfiles: PerfilesRepository) => Promise<T>) =>
      fn(crisisRepoDouble as CrisisRepository, perfilesRepoDouble as PerfilesRepository),
    conDocente: <T>(_adulto: Adulto, _id: string, fn: (repo: PerfilesRepository) => Promise<T>) =>
      fn(perfilesRepoDouble as PerfilesRepository),
    autorizado: <T>(_adulto: Adulto, _id: string, _uso: string, fn: (repo: CrisisRepository) => Promise<T>) =>
      fn(crisisRepoDouble as CrisisRepository),
  } as unknown as PerfilesService;

  const analisisSvc = new AnalisisService(perfilesDouble, externoCaido, local);
  assert.equal(analisisSvc.finalidad, 'ANALISIS_EXTERNO_IA');
  const dece: Adulto = { id: randomUUID(), rol: 'DECE_INCLUSION' };
  const docente: Adulto = { id: randomUUID(), rol: 'DOCENTE' };

  // generar() propaga indisponible ante 503 y ante timeout sin bloquear el resto del dominio.
  await assert.rejects(analisisSvc.generar(dece, perfil.id, 'AULA'), { motivo: 'indisponible' });
  modoExterno = 'timeout';
  await assert.rejects(analisisSvc.generar(dece, perfil.id, 'AULA'), { motivo: 'indisponible' });

  // diac() activa el respaldo local determinista ante 503 y ante timeout.
  const expedienteId = randomUUID();
  modoExterno = 'caido503';
  const diac503 = await analisisSvc.diac(dece, perfil.id, expedienteId, 2);
  assert.equal(diac503.respaldoLocal, true);
  assert.equal(diac503.requiereValidacionHumana, true);
  assert.equal(diac503.aprobado, false);

  modoExterno = 'timeout';
  const diacTimeout = await analisisSvc.diac(dece, perfil.id, expedienteId, 1);
  assert.equal(diacTimeout.respaldoLocal, true);
  assert.equal(diacTimeout.requiereValidacionHumana, true);

  // chat() opera exclusivamente con el motor local (cero llamadas al adaptador externo).
  const llamadasAntesChat = llamadasExternas;
  const respuestaChat = await analisisSvc.chat(docente, perfil.id, '¿Qué hago si hay mucho ruido?');
  assert.ok(respuestaChat.respuesta.length > 0);
  assert.equal(llamadasExternas, llamadasAntesChat);

  // CrisisService (ABC, catálogo y reporte básico) no depende de MotorAnalisisIAPort ni red.
  const crisisSvc = new CrisisService(perfilesDouble, {
    catalogo: () => base,
    contenido: () => undefined,
  });
  const episodio = await crisisSvc.registrar(docente, {
    perfilId: perfil.id, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA',
  });
  assert.equal(episodio.recurso.tecnica, 'A');
  assert.deepEqual(await crisisSvc.catalogo(docente, perfil.id), base);
  assert.deepEqual(await crisisSvc.reporteBasico(dece, perfil.id),
    { total: 3, si: 1, parcial: 1, no: 0, sinValoracion: 1 });
});

void test('OH-31 CA-04 | fronteras de contexto, cero infraestructura en servicios/controladores y cero reglas de negocio en SQL (001-012)', () => {
  const raizBackend = path.resolve(__dirname, '../..');
  const leerArchivosTs = (subcarpeta: string) => {
    const dir = path.join(raizBackend, 'src', subcarpeta);
    return fs.readdirSync(dir)
      .filter(nombre => nombre.endsWith('.ts'))
      .map(nombre => ({ nombre, contenido: fs.readFileSync(path.join(dir, nombre), 'utf8') }));
  };

  // Servicios y controladores no importan repositorios, paquetes de infraestructura ni fetch directo.
  for (const carpeta of ['services', 'controllers'] as const) {
    for (const archivo of leerArchivosTs(carpeta)) {
      const ruta = `${carpeta}/${archivo.nombre}`;
      assert.doesNotMatch(archivo.contenido, /from\s+['"]\.{1,2}\/repositories\//, `${ruta} importa repositories`);
      assert.doesNotMatch(archivo.contenido, /from\s+['"](?:pg|exceljs|koffi|mespeak)['"]/, `${ruta} importa paquete de infraestructura`);
      assert.doesNotMatch(archivo.contenido, /\bfetch\s*\(/, `${ruta} invoca fetch directamente`);
    }
  }

  // Lista cerrada de tablas permitidas por repositorio de contexto.
  const tablasPermitidas: Record<string, string[]> = {
    'identidad.repository.ts': ['users', 'sesiones'],
    'crisis.repository.ts': ['registros_crisis_abc'],
    'directorio.repository.ts': ['courses', 'directory_teachers', 'students', 'teacher_assignments'],
    'documentos.repository.ts': ['private_documents', 'pending_document_uploads'],
    'importaciones.repository.ts': ['courses', 'imported_students_map', 'student_imports', 'students'],
    'auditoria.repository.ts': ['audit_logs'],
    'arco.repository.ts': [
      'diac_validaciones', 'clinical_records', 'classroom_guidelines', 'observaciones_aula',
      'registros_crisis_abc', 'private_documents', 'imported_students_map', 'consentimientos_lopdp',
      'students', 'arco_pending_cleanups',
    ],
    'perfiles.repository.ts': [
      'students', 'courses', 'users', 'consentimientos_lopdp',
      'classroom_guidelines', 'observaciones_aula', 'clinical_records', 'diac_validaciones',
    ],
  };
  const palabrasReservadas = new Set(['recientes', 'un', 'otra']);
  for (const [archivo, permitidas] of Object.entries(tablasPermitidas)) {
    const contenido = fs.readFileSync(path.join(raizBackend, 'src', 'repositories', archivo), 'utf8');
    // Ignorar comentarios de línea para no confundir prosa con SQL.
    const sinComentarios = contenido.replace(/\/\/.*$/gm, '');
    const encontradas = new Set<string>();
    for (const match of sinComentarios.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_][a-z0-9_]*)\b/gi)) {
      const tabla = match[1]!.toLowerCase();
      if (palabrasReservadas.has(tabla)) continue;
      // Ignorar alias o palabras en literales SQL como "FROM (" o CTEs conocidas.
      if (tabla === 'pg_roles' || tabla === 'pg_class') continue;
      encontradas.add(tabla);
    }
    const noPermitidas = [...encontradas].filter(t => !permitidas.includes(t));
    assert.deepEqual(noPermitidas, [], `${archivo} referencia tablas fuera de su contexto: ${noPermitidas.join(', ')}`);
  }

  // Migraciones 001..012: solo DDL, RLS, índices y los 11 helpers LANGUAGE sql STABLE (sin triggers ni procedimientos).
  const dirMigraciones = path.join(raizBackend, 'migrations');
  const archivosSql = fs.readdirSync(dirMigraciones).filter(f => f.endsWith('.sql')).sort();
  assert.deepEqual(archivosSql, [
    '001_core.sql', '002_institutions.sql', '003_rls.sql', '004_directorio.sql',
    '005_cierre.sql', '006_analisis_local.sql', '007_analisis_externo.sql',
    '008_aula_diac.sql', '009_documentos_privados.sql', '010_importaciones_escolares.sql',
    '011_documentos_historial.sql', '012_audit_logs_arco.sql',
  ]);
  const migrateTs = fs.readFileSync(path.join(raizBackend, 'src', 'migrate.ts'), 'utf8');
  for (const archivo of archivosSql) {
    assert.ok(migrateTs.includes(`'${archivo}'`), `migrate.ts omite ${archivo}`);
  }
  const helpersPermitidos = new Set([
    'app_institution_id', 'app_user_id', 'app_role', 'app_session_hash', 'app_login_email',
    'app_is_member', 'app_psychologist_consent', 'app_permiso_aula', 'app_valid_family_ids',
    'app_arco_student_id', 'app_titular_arco',
  ]);
  const funcionesEncontradas: string[] = [];
  for (const archivo of archivosSql) {
    const sql = fs.readFileSync(path.join(dirMigraciones, archivo), 'utf8')
      .replace(/--.*$/gm, '');
    assert.doesNotMatch(sql, /\bCREATE\s+TRIGGER\b/i, `${archivo} contiene CREATE TRIGGER`);
    assert.doesNotMatch(sql, /\bCREATE\s+(?:OR\s+REPLACE\s+)?PROCEDURE\b/i, `${archivo} contiene PROCEDURE`);
    assert.doesNotMatch(sql, /\bLANGUAGE\s+plpgsql\b/i, `${archivo} usa plpgsql`);
    assert.doesNotMatch(sql, /\bDO\s+\$\$/i, `${archivo} contiene bloque DO`);
    for (const fn of sql.matchAll(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-z_][a-z0-9_]*)\s*\([\s\S]*?(?=;|\bBEGIN\s+ATOMIC\b|\bRETURN\b)/gi)) {
      const nombre = fn[1]!.toLowerCase();
      assert.ok(helpersPermitidos.has(nombre), `${archivo} define función no listada: ${nombre}`);
      assert.match(fn[0], /\bLANGUAGE\s+sql\s+STABLE\b/i, `${archivo}:${nombre} debe ser LANGUAGE sql STABLE`);
      funcionesEncontradas.push(nombre);
    }
  }
  assert.deepEqual([...new Set(funcionesEncontradas)].sort(), [...helpersPermitidos].sort());
});
