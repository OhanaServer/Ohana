import { z } from 'zod';
import { antecedentes, conductas, consecuencias, decisiones, finalidades, valoraciones } from '../entities/domain';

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
export const consultaConsentimientos = z.strictObject({ perfilId: uuid });
export const seleccion = z.strictObject({
  perfilId: uuid,
  antecedente: z.enum(antecedentes),
  conducta: z.enum(conductas),
  consecuencia: z.enum(consecuencias),
});
export const valoracion = z.strictObject({ efectividad: z.enum(valoraciones) });
export const pagina = z.strictObject({
  limite: z.string().regex(/^([1-9][0-9]?|100)$/).optional(),
  desde: z.string().regex(/^(0|[1-9][0-9]{0,8})$/).optional(),
});

export type Registro = z.infer<typeof registro>;
export type Login = z.infer<typeof login>;
export type NuevoPerfil = z.infer<typeof nuevoPerfil>;
export type CambioPerfil = z.infer<typeof perfil>;
export type Decision = z.infer<typeof consentimiento>;
export type Seleccion = z.infer<typeof seleccion>;
export type Pagina = z.infer<typeof pagina>;
