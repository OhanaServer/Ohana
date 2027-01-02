import SwaggerParser from '@apidevtools/swagger-parser';
import { type INestApplication, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { Ajv2020 } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { errores } from '../src/controllers/errores';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

const archivo = join(__dirname, '../../contracts/openapi.v1.json');
// Copia de v2.0.0 (7033939), independiente de openapi:export y del diff incremental de CI.
const publicado = join(__dirname, '../../contracts/baselines/openapi.v1-2.0.0.json');
const shaPublicado = 'cafb88d799e372823cb9772d8208994196b9e20901c109573a8bf5d0a7b81288';
const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
const esquema = z.record(z.string(), z.unknown());
const medio = z.looseObject({ schema: esquema, example: z.unknown().optional() });
const contenido = z.record(z.string(), medio);
const parametro = z.looseObject({
  name: z.string(), in: z.enum(['header', 'query', 'path']), required: z.boolean(),
  schema: esquema, example: z.string(),
});
const operacion = z.looseObject({
  operationId: z.string(), security: z.array(z.strictObject({ bearer: z.array(z.string()) })),
  parameters: z.array(parametro).default([]),
  requestBody: z.looseObject({ required: z.literal(true), content: contenido }).optional(),
  responses: z.record(z.string(), z.looseObject({ content: contenido.optional() })),
});
const contrato = z.looseObject({
  openapi: z.literal('3.1.0'), servers: z.tuple([z.looseObject({ url: z.literal('/api/v1') })]),
  components: z.looseObject({ securitySchemes: z.looseObject({ bearer: z.looseObject({ type: z.literal('http'), scheme: z.literal('bearer') }) }) }),
  paths: z.record(z.string(), z.record(z.string(), operacion)),
});
type Contrato = z.infer<typeof contrato>;
type Operacion = z.infer<typeof operacion>;

// Después de resolver $ref, comparar la superficie publicada incluso si el PR
// regeneró el JSON. Se admiten rutas nuevas y cambios de ejemplos/documentación.
// Ignorar únicamente metadatos de documentación, nunca campos del modelo llamados "example".
function firma(valor: unknown, mapa = false): unknown {
  if (Array.isArray(valor)) return valor.map((item: unknown) => firma(item));
  if (!valor || typeof valor !== 'object') return valor;
  return Object.fromEntries(Object.entries(valor)
    .filter(([clave]) => mapa || !['example', 'examples', 'description', 'summary', 'tags'].includes(clave))
    .map(([clave, dato]) => [clave, firma(dato, ['properties', 'headers', 'content', 'responses'].includes(clave))]));
}

export function compatible(base: Contrato, actual: Contrato) {
  assert.deepEqual(actual.servers, base.servers, 'Prefijo del contrato v1 alterado');
  assert.deepEqual(firma(actual.components.securitySchemes.bearer), firma(base.components.securitySchemes.bearer));
  assert.deepEqual(actual.security, base.security);
  for (const [ruta, metodos] of Object.entries(base.paths)) {
    for (const [metodo, antes] of Object.entries(metodos)) {
      const clave = metodo + ' ' + ruta;
      const despues = actual.paths[ruta]?.[metodo];
      assert.ok(despues, 'Operación eliminada: ' + clave);
      assert.deepEqual(firma(despues), firma(antes), 'Contrato v1 alterado: ' + clave);
    }
  }
}

function validar(schema: object, dato: unknown, nombre: string) {
  const comprobar = ajv.compile(schema);
  assert.ok(comprobar(dato), nombre + ' ' + ajv.errorsText(comprobar.errors));
}

function rutasNest(app: INestApplication) {
  const scanner = new MetadataScanner();
  const reflector = app.get(Reflector);
  const rutas: string[] = [];
  for (const modulo of app.get(ModulesContainer).values()) {
    for (const wrapper of modulo.controllers.values()) {
      const ctl = wrapper.metatype;
      if (!ctl) continue;
      const raiz = reflector.get<string>(PATH_METADATA, ctl);
      const proto = ctl.prototype as Record<string, unknown>;
      for (const nombre of scanner.getAllMethodNames(proto)) {
        const handler = proto[nombre];
        if (typeof handler !== 'function') continue;
        const metodo = reflector.get<RequestMethod>(METHOD_METADATA, handler);
        if (metodo === undefined) continue;
        const ruta = reflector.get<string>(PATH_METADATA, handler);
        const path = ('/' + raiz + '/' + ruta).replace(/\/+/g, '/').replace(/:(\w+)/g, '{$1}');
        const acceso = reflector.get<boolean>('publico', handler) ? 'publico' : 'bearer';
        rutas.push([RequestMethod[metodo], path, acceso].join(' '));
      }
    }
  }
  return rutas.sort();
}

function ejemplos(op: Operacion) {
  for (const p of op.parameters) validar(p.schema, p.example, p.name);
  const cuerpos = [op.requestBody, ...Object.values(op.responses)];
  for (const cuerpo of cuerpos) {
    const json = cuerpo?.content?.['application/json'];
    if (!json) continue;
    // Una respuesta con variantes (ABC o dictado) debe cerrar cada objeto por separado.
    const variantes = json.schema.oneOf === undefined ? [json.schema] : z.array(esquema).min(2).parse(json.schema.oneOf);
    for (const variante of variantes) assert.equal(variante.additionalProperties, false, op.operationId);
    validar(json.schema, json.example, op.operationId);
  }
}

async function leer(ruta: string) {
  // La especificación debe ser autocontenida. No se resuelven referencias externas.
  return contrato.parse(await SwaggerParser.validate(ruta, { resolve: { external: false } }));
}

export async function comprobarDocumento(app: INestApplication) {
  const respuesta = await fetch(await app.getUrl() + '/api/v1/openapi.json');
  assert.equal(respuesta.status, 200);
  assert.deepEqual(await respuesta.json(), JSON.parse(await readFile(archivo, 'utf8')),
    'El documento publicado difiere de contracts/openapi.v1.json');
  const congelado = (await readFile(publicado, 'utf8')).replace(/\r\n/g, '\n');
  assert.equal(createHash('sha256').update(congelado).digest('hex'), shaPublicado, 'Se modificó la línea base publicada');
  const spec = await leer(archivo);
  compatible(await leer(publicado), spec);
  if (process.env.OPENAPI_BASE) compatible(await leer(process.env.OPENAPI_BASE), spec);
  const rutas = ['GET /openapi.json publico'];
  for (const [ruta, metodos] of Object.entries(spec.paths)) {
    for (const [metodo, op] of Object.entries(metodos)) {
      ejemplos(op);
      rutas.push([metodo.toUpperCase(), ruta, op.security.length ? 'bearer' : 'publico'].join(' '));
    }
  }
  assert.deepEqual(rutas.sort(), rutasNest(app), 'Diferencias entre Nest y OpenAPI en rutas, verbos o autenticación');
  return spec;
}

type Peticion = {
  pcm?: Buffer<ArrayBuffer>;
  token?: string; body?: unknown; raw?: string; path?: Record<string, string>;
  query?: Record<string, string>; headers?: Record<string, string>;
};

export class ClienteContrato {
  readonly cubiertas = new Set<string>();
  constructor(private readonly url: string, readonly spec: Contrato) {}

  async enviar(method: string, ruta: string, estado: number, datos: Peticion = {}): Promise<unknown> {
    const op = this.spec.paths[ruta]?.[method.toLowerCase()];
    assert.ok(op, 'Operación sin documentar: ' + method + ' ' + ruta);
    const headers = new Headers(datos.headers);
    const url = new URL(this.url + '/api/v1' + ruta.replace(/\{(\w+)\}/g,
      (_texto, clave: string) => encodeURIComponent(datos.path?.[clave] ?? '')));
    url.search = new URLSearchParams(datos.query).toString();
    if (datos.token) headers.set('Authorization', 'Bearer ' + datos.token);
    const body = datos.pcm ?? datos.raw ?? JSON.stringify(datos.body);
    if (body !== undefined) headers.set('Content-Type', datos.pcm ? 'audio/pcm' : 'application/json');
    if (estado < 400) {
      for (const nombre of Object.keys(datos.query ?? {})) {
        assert.ok(op.parameters.some(p => p.in === 'query' && p.name === nombre),
          'Parámetro de consulta sin documentar: ' + op.operationId + ' ' + nombre);
      }
      for (const p of op.parameters) {
        const valor = p.in === 'header' ? headers.get(p.name) : datos[p.in]?.[p.name];
        if (valor != null || p.required) validar(p.schema, valor, p.name);
      }
      if (datos.pcm) {
        assert.deepEqual(op.requestBody?.content['audio/pcm']?.schema, { type: 'string', format: 'binary' });
        assert.ok(datos.pcm.length > 0 && datos.pcm.length <= 256000 && datos.pcm.length % 2 === 0);
      } else if (op.requestBody) validar(op.requestBody.content['application/json']!.schema, datos.body, op.operationId);
    }
    const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(15000) });
    assert.equal(res.status, estado, op.operationId);
    const doc = op.responses[estado];
    assert.ok(doc, 'Estado no documentado: ' + op.operationId + ' ' + estado);
    if (estado < 300) this.cubiertas.add(op.operationId + ' ' + estado);
    if (!doc.content) {
      assert.equal(await res.text(), '');
      return;
    }
    const tipo = res.headers.get('content-type')?.split(';')[0];
    assert.ok(tipo && doc.content[tipo], 'Content-Type inesperado en ' + op.operationId);
    if (tipo === 'video/mp4') {
      const bytes = await res.arrayBuffer();
      assert.ok(bytes.byteLength > 0);
      return bytes.byteLength;
    }
    if (tipo === 'application/pdf' || tipo === 'text/csv'
      || tipo === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
      const bytes = await res.arrayBuffer();
      assert.ok(bytes.byteLength > 0);
      return Buffer.from(bytes);
    }
    const dato: unknown = await res.json();
    if (estado >= 400) {
      const par = errores[estado as keyof typeof errores];
      assert.ok(par);
      z.strictObject({ code: z.literal(par[0]), message: z.literal(par[1]), traceId: z.uuidv4() }).parse(dato);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    }
    validar(doc.content[tipo].schema, dato, op.operationId + ' ' + estado);
    return dato;
  }

  verificarCobertura() {
    const requeridas = Object.values(this.spec.paths).flatMap(metodos => Object.values(metodos)).flatMap(op =>
      Object.keys(op.responses).filter(estado => estado.startsWith('2')).map(estado => op.operationId + ' ' + estado));
    assert.deepEqual([...this.cubiertas].sort(), requeridas.sort());
    console.log('Respuestas HTTP de éxito verificadas:', requeridas.length);
  }
}
