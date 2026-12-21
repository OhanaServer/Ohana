import { Controller, Get } from '@nestjs/common';
import { z } from 'zod';
import * as dto from '../dtos/requests';
import { roles, valoraciones } from '../entities/domain';
import { aviso } from '../services/perfiles.service';
import { Publico } from './http';

const fecha = z.iso.datetime();
const adulto = z.strictObject({ id: dto.uuid, rol: z.enum(roles) });
const avisos = z.strictObject({
  version: z.string(), alcance: z.string(), acceso: z.string(), retiro: z.string(),
  finalidades: z.strictObject({ REGISTRO_ABC: z.string(), INTERVENCION: z.string(), HISTORIAL: z.string() }),
}).meta({ examples: [aviso] });
const ficha = z.strictObject({
  perfil: dto.perfil.extend({ id: dto.uuid, familiaId: dto.uuid }), aviso: avisos,
});
const constancia = dto.consentimiento.extend({ autorizanteId: dto.uuid, momento: fecha });
const recurso = z.strictObject({ tecnica: z.string(), video: z.string(), guia: z.string() });
const catalogo = z.strictObject({ recursos: z.array(recurso), aviso: avisos });
const episodio = dto.seleccion.extend({
  id: dto.uuid, momento: fecha, tecnica: z.string(), video: z.string(),
  efectividad: z.enum(valoraciones).nullable(), valoradaEn: fecha.nullable(),
});
const fallo = z.strictObject({ code: z.string(), message: z.string(), traceId: dto.uuid });

function schema(tipo: z.ZodType) {
  const json = z.toJSONSchema(tipo, { io: 'input' });
  delete json.$schema;
  return json;
}

function json(tipo: z.ZodType) {
  return { content: { 'application/json': { schema: schema(tipo) } } };
}

function parametro(name: string, location: 'query' | 'path' | 'header', tipo: z.ZodType, required = false) {
  return { name, in: location, required, schema: schema(tipo) };
}

const id = parametro('id', 'path', dto.uuid, true);
type Opciones = {
  publico?: boolean; body?: z.ZodType; status?: number; parametros?: ReturnType<typeof parametro>[];
};

function operacion(summary: string, resultado: z.ZodType | null, opciones: Opciones = {}) {
  const { publico, body, status = 200, parametros } = opciones;
  return {
    summary,
    security: publico ? [] : [{ bearer: [] }],
    parameters: parametros,
    requestBody: body && { required: true, ...json(body) },
    responses: {
      [status]: { description: 'Operación correcta', ...(resultado && json(resultado)) },
      ...Object.fromEntries([400, 401, 403, 404, 409, 413, 500].map(codigo =>
        [codigo, { description: 'Error de la API', ...json(fallo) }])),
    },
  };
}

const mp4 = { description: 'MP4 local', content: { 'video/mp4': { schema: { type: 'string', format: 'binary' } } } };
const documento = {
  openapi: '3.1.0',
  info: { title: 'Ohana · Core ABC', version: '1.0.0', description: aviso.alcance },
  servers: [{ url: '/api/v1' }],
  components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
  paths: {
    '/auth/registro': { post: operacion('Registrar adulto', adulto,
      { publico: true, body: dto.registro, status: 201 }) },
    '/auth/login': { post: operacion('Iniciar sesión', adulto.extend({ token: z.string(), vence: fecha }),
      { publico: true, body: dto.login }) },
    '/auth/logout': { post: operacion('Cerrar sesión', null, { status: 204 }) },
    '/avisos': { get: operacion('Aviso vigente', avisos, { publico: true }) },
    '/ninos': {
      get: operacion('Listar perfiles propios vigentes', z.strictObject({ perfiles: z.array(ficha.shape.perfil), aviso: avisos })),
      post: operacion('Crear perfil con consentimiento', ficha, { body: dto.nuevoPerfil, status: 201 }),
    },
    '/ninos/{id}': {
      get: operacion('Consultar perfil familiar', ficha, { parametros: [id] }),
      put: operacion('Actualizar perfil familiar', ficha, { parametros: [id], body: dto.perfil }),
    },
    '/consentimientos': {
      get: operacion('Consultar decisiones como titular', z.strictObject({ decisiones: z.array(constancia), aviso: avisos }),
        { parametros: [parametro('perfilId', 'query', dto.uuid, true)] }),
      post: operacion('Registrar decisión por finalidad', z.strictObject({ constancia, aviso: avisos }),
        { body: dto.consentimiento, status: 201 }),
    },
    '/crisis': { post: operacion('Registrar ABC y recomendar recurso',
      recurso.extend({ episodioId: dto.uuid, aviso: avisos }), {
        body: dto.seleccion, status: 201, parametros: [parametro('Idempotency-Key', 'header', dto.uuid)],
      }) },
    '/ninos/{id}/crisis/{episodioId}/valoracion': { put: operacion('Valorar el episodio propio',
      z.strictObject({ episodio, aviso: avisos }), {
        body: dto.valoracion, parametros: [id, parametro('episodioId', 'path', dto.uuid, true)],
      }) },
    '/ninos/{id}/historial': { get: operacion('Consultar historial autorizado',
      z.strictObject({ episodios: z.array(episodio), limite: z.int(), desde: z.int(), aviso: avisos }),
      { parametros: [id, parametro('limite', 'query', dto.pagina.shape.limite.unwrap()),
        parametro('desde', 'query', dto.pagina.shape.desde.unwrap())] }) },
    '/ninos/{id}/catalogo': { get: operacion('Consultar orden de técnicas del perfil', catalogo, { parametros: [id] }) },
    '/catalogo': { get: operacion('Ayuda sin registro', catalogo, { publico: true }) },
    '/videos/{clave}': { get: {
      summary: 'Reproducir video local', security: [],
      parameters: [parametro('clave', 'path', z.string(), true), parametro('Range', 'header', z.string())],
      responses: { 200: mp4, 206: mp4, 404: { description: 'Video ausente', ...json(fallo) },
        416: { description: 'Rango inválido', ...json(fallo) } },
    } },
  },
};

@Controller()
export class OpenApiController {
  @Publico() @Get('openapi.json')
  especificacion(): object { return documento; }
}
