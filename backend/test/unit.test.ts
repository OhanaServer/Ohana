import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cierre, nuevoPerfil, seleccion, valoracion } from '../src/dtos/requests';
import type { Adulto, Consentimiento, Recurso } from '../src/entities/domain';
import { priorizar } from '../src/services/crisis.service';
import { aviso, permite } from '../src/services/perfiles.service';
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
