export type Motivo = 'datos' | 'sesion' | 'permiso' | 'ausente' | 'conflicto'
  | 'riesgo' | 'salida' | 'indisponible' | 'exceso';

export class ErrorDominio extends Error {
  constructor(readonly motivo: Motivo) {
    super(motivo);
  }
}
