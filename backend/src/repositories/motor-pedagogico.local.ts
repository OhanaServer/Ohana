import { Injectable } from '@nestjs/common';
import type { Categoria } from '../entities/domain';
import type { MotorAnalisisIAPort } from '../ports/output';

// Motor determinista del piloto. No usa credenciales, red ni datos persistentes.
@Injectable()
export class MotorPedagogicoLocal implements MotorAnalisisIAPort {
  analizar(categoria: Categoria, cancelacion: AbortSignal) {
    cancelacion.throwIfAborted();
    const ajustes = { AMBIENTE: 'ESPACIO_TRANQUILO', TRANSICIONES: 'SECUENCIA_VISUAL', TIEMPOS: 'TURNO_VISIBLE' };
    return Promise.resolve({ ajuste: ajustes[categoria] });
  }
}
