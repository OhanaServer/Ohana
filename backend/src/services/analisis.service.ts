import { Inject, Injectable } from '@nestjs/common';
import type { Adulto, Categoria, FinalidadAnalisis, Grado } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import { MOTOR_ANALISIS, type CrisisRepository, type MotorAnalisisIAPort } from '../ports/output';
import { GeminiApiAdapter } from '../repositories/gemini-api.adapter';
import { MotorPedagogicoLocal } from '../repositories/motor-pedagogico.local';
import { anonimizar } from './anonimizacion';
import { prepararBorrador, prepararDiac, sugerencia } from './borrador';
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

// Clasificación local de vocabulario de aula. No se envían preguntas ni pautas al proveedor.
export function temaDeAula(texto: string): Categoria | undefined {
  const limpio = texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (/\b(ruidos?|sonidos?|ambiente|espacio|oidos|volumen)\b/.test(limpio)) return 'AMBIENTE';
  if (/\b(cambios?|cambiar|transicion(es)?|rutina|anticipar)\b/.test(limpio)) return 'TRANSICIONES';
  if (/\b(espera[rs]?|tiempos?|turnos?|pausa)\b/.test(limpio)) return 'TIEMPOS';
}

@Injectable()
export class AnalisisService {
  readonly finalidad: FinalidadAnalisis;
  private readonly plazoMs: number;

  constructor(
    private readonly perfiles: PerfilesService,
    @Inject(MOTOR_ANALISIS) private readonly motor: MotorAnalisisIAPort,
    private readonly local: MotorPedagogicoLocal,
  ) {
    // Derivado del adaptador efectivamente inyectado, no de process.env en cada solicitud.
    const esGemini = this.motor instanceof GeminiApiAdapter;
    this.finalidad = esGemini ? 'ANALISIS_EXTERNO_IA' : 'ANALISIS_LOCAL';
    this.plazoMs = esGemini ? this.motor.timeoutMs : 1500;
  }

  async chat(adulto: Adulto, id: string, consulta: string) {
    // Contexto reconstruido por petición. INTERVENCION no permite analizar el historial del niño.
    const pautas = await this.perfiles.pautas(adulto, id);
    const tema = temaDeAula(consulta) ?? pautas.map(p => temaDeAula(p.pauta)).find(t => t !== undefined);
    const respuesta = tema ? sugerencia(await consultarMotor(this.local, tema))
      : '¿Quieres consultar sobre ruido, cambios de actividad o tiempos de espera?';
    return this.perfiles.conDocente(adulto, id, () => Promise.resolve({
      student_id: id, respuesta, requiereValidacionHumana: true,
    }));
  }

  private autorizado<T>(adulto: Adulto, id: string, finalidad: FinalidadAnalisis,
    expediente: string | undefined, fn: (repo: CrisisRepository) => Promise<T>) {
    return this.perfiles.conPermisoAnalisis(adulto, id, async (repo, perfiles) => {
      if (expediente && !(await perfiles.tieneExpediente(id, expediente))) throw new ErrorDominio('ausente');
      return fn(repo);
    }, finalidad);
  }

  private async borrador(adulto: Adulto, id: string, ambito: 'AULA' | 'GENERAL', motor: MotorAnalisisIAPort,
    finalidad: FinalidadAnalisis, plazoMs: number, expediente?: string) {
    const categoria = await this.autorizado(adulto, id, finalidad, expediente,
      async repo => anonimizar(await repo.antecedentesRecientes(id)));
    // Soltar conexión y bloqueo del perfil antes de esperar. Un retiro durante la espera
    // debe impedir la entrega, sin retrasar la atención de crisis.
    const respuesta = await consultarMotor(motor, categoria, plazoMs);
    return this.autorizado(adulto, id, finalidad, expediente,
      () => Promise.resolve(prepararBorrador(categoria, ambito, respuesta)));
  }

  generar(adulto: Adulto, id: string, ambito: 'AULA' | 'GENERAL') {
    return this.borrador(adulto, id, ambito, this.motor, this.finalidad, this.plazoMs);
  }

  async diac(adulto: Adulto, id: string, expediente: string, grado: Grado) {
    if (adulto.rol !== 'DECE_INCLUSION') throw new ErrorDominio('permiso');
    try {
      const datos = await this.borrador(adulto, id, 'AULA', this.motor, this.finalidad, this.plazoMs, expediente);
      return prepararDiac(grado, datos, false);
    } catch (error) {
      if (this.finalidad === 'ANALISIS_LOCAL' || !(error instanceof ErrorDominio) || error.motivo !== 'indisponible') {
        throw error;
      }
      // El permiso externo nunca habilita por sí solo un segundo uso local.
      const datos = await this.borrador(adulto, id, 'AULA', this.local, 'ANALISIS_LOCAL', 1500, expediente);
      return prepararDiac(grado, datos, true);
    }
  }
}
