import { Inject, Injectable } from '@nestjs/common';
import type { Adulto, Categoria, FinalidadAnalisis } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import { MOTOR_ANALISIS, type MotorAnalisisIAPort } from '../ports/output';
import { GeminiApiAdapter } from '../repositories/gemini-api.adapter';
import { anonimizar } from './anonimizacion';
import { prepararBorrador } from './borrador';
import { PerfilesService } from './perfiles.service';

export async function consultarMotor(motor: MotorAnalisisIAPort, categoria: Categoria, plazoMs = 1500) {
  const control = new AbortController();
  let temporizador: NodeJS.Timeout | undefined;
  const vencimiento = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => {
      control.abort();
      rechazar(new ErrorDominio('indisponible'));
    }, plazoMs);
  });
  try {
    return await Promise.race([motor.analizar(categoria, control.signal), vencimiento]);
  } catch (error) {
    if (error instanceof ErrorDominio && error.motivo === 'salida') throw error;
    throw new ErrorDominio('indisponible');
  } finally {
    clearTimeout(temporizador);
  }
}

@Injectable()
export class AnalisisService {
  readonly finalidad: FinalidadAnalisis;
  private readonly plazoMs: number;

  constructor(
    private readonly perfiles: PerfilesService,
    @Inject(MOTOR_ANALISIS) private readonly motor: MotorAnalisisIAPort,
  ) {
    // Derivado del adaptador efectivamente inyectado, no de process.env en cada solicitud.
    const esGemini = this.motor instanceof GeminiApiAdapter;
    this.finalidad = esGemini ? 'ANALISIS_EXTERNO_IA' : 'ANALISIS_LOCAL';
    this.plazoMs = esGemini ? this.motor.timeoutMs : 1500;
  }

  async generar(adulto: Adulto, id: string, ambito: 'AULA' | 'GENERAL') {
    const categoria = await this.perfiles.conPermisoAnalisis(adulto, id, async repo =>
      anonimizar(await repo.antecedentesRecientes(id)), this.finalidad);
    // Soltar conexión y bloqueo del perfil antes de esperar. Un retiro durante la espera
    // debe impedir la entrega, sin retrasar la atención de crisis.
    const respuesta = await consultarMotor(this.motor, categoria, this.plazoMs);
    return this.perfiles.conPermisoAnalisis(adulto, id, () =>
      Promise.resolve(prepararBorrador(categoria, ambito, respuesta)), this.finalidad);
  }
}
