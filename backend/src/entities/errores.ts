export type Motivo = 'datos' | 'sesion' | 'permiso' | 'ausente' | 'conflicto';

export class ErrorDominio extends Error {
  constructor(readonly motivo: Motivo) {
    super(motivo);
  }
}
