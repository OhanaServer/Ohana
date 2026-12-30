import { z } from 'zod';
import {
  antecedentes,
  conductas,
  consecuencias,
  decisiones,
  finalidades,
  tiposDocumentoPermitidos,
  tiposImportacion,
  valoraciones,
} from '../entities/domain';

export const uuid = z.uuidv4().toLowerCase();
const credenciales = {
  correo: z.email().max(254).toLowerCase(),
  clave: z.string().min(12).max(128).regex(/\S/),
};
export const registro = z.strictObject({ ...credenciales, rol: z.literal('FAMILIA') });
export const login = z.strictObject(credenciales);
export const perfil = z.strictObject({
  alias: z.string().trim().min(1).max(40).regex(/^[\p{L}\p{M} -]+$/u),
  edad: z.int().min(3).max(8),
});
const version = z.string().min(1).max(20);
export const nuevoPerfil = perfil.extend({
  consentimiento: z.strictObject({ version, decision: z.literal('ACEPTAR') }),
});
export const consentimiento = z.strictObject({
  perfilId: uuid, finalidad: z.enum(finalidades), destinatarioId: uuid,
  decision: z.enum(decisiones), version,
});
export const consultaPerfil = z.strictObject({ perfilId: uuid });
export const permisoAnalisis = consentimiento.pick({ destinatarioId: true, decision: true, version: true });
export const analisis = z.strictObject({ ambito: z.enum(['AULA', 'GENERAL']) });
export const sinParametros = z.strictObject({});
export const consultaEstudiantes = z.strictObject({ cursoId: uuid.optional() });
export const consultaDocumentos = z.strictObject({ studentId: uuid.optional() });
export const subirDocumento = z.strictObject({
  studentId: uuid.optional(),
  contentType: z.enum(tiposDocumentoPermitidos),
  contenidoBase64: z.string().min(1).max(7_000_000),
});
export const importacionEstudiantes = z.strictObject({
  formato: z.enum(tiposImportacion),
  contenidoBase64: z.string().min(1).max(7_000_000),
});
export const claveImportacion = z.string().trim().min(8).max(128).regex(/^[\w.:-]+$/);
export const seleccion = z.strictObject({
  perfilId: uuid,
  antecedente: z.enum(antecedentes),
  conducta: z.enum(conductas),
  consecuencia: z.enum(consecuencias),
});
export const valoracion = z.strictObject({ efectividad: z.enum(valoraciones) });
export const cierre = z.strictObject({ efectividad: valoracion.shape.efectividad.nullish() });
export const pagina = z.strictObject({
  limite: z.string().regex(/^([1-9][0-9]?|100)$/).optional(),
  desde: z.string().regex(/^(0|[1-9][0-9]{0,8})$/).optional(),
});
