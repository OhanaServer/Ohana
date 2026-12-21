import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nuevoPerfil, seleccion } from '../src/dtos/requests';
import type { Adulto, Consentimiento, Recurso } from '../src/entities/domain';
import { priorizar } from '../src/services/crisis.service';
import { aviso, permite } from '../src/services/perfiles.service';
import { randomUUID } from 'node:crypto';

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
