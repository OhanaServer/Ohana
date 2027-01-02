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

// Las intenciones del chat no amplían las categorías permitidas para análisis externo.
type TemaAula = Categoria | 'MALESTAR' | 'PAUSA';

function normalizar(texto: string) {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
}

export function temaDeAula(texto: string): TemaAula | undefined {
  const limpio = normalizar(texto);
  if (/\b(llor(?:a|ar|ando|an|e|o)|llanto|frustr(?:a|acion|ado|ada|arse|an)|bloque(?:o|a|arse|ado|ada|an))\b/.test(limpio)) {
    return 'MALESTAR';
  }
  if (/\b(ruidos?|ruidos[oa]s?|sonidos?|ambiente|oidos|volumen|sobrecarga auditiva|sensibilidad auditiva|bullicio)\b/.test(limpio)) {
    return 'AMBIENTE';
  }
  if (/\b(cambi(?:os?|ar|amos|an|a|ando)|transicion(?:es)?|rutinas?|anticipar)\b/.test(limpio)
    || /\b(pasar|pasamos|pasa|ir) (de .+ )?a (otra|la siguiente) (tarea|actividad|clase)\b/.test(limpio)) {
    return 'TRANSICIONES';
  }
  if (/\b(pausas?|espacio|descans(?:os?|ar)|respiro|tomarse un momento)\b/.test(limpio)) return 'PAUSA';
  if (/\b(espera(?:r|s|ndo|mos|n)?|tiempos?|turnos?|fila|cola)\b/.test(limpio)) return 'TIEMPOS';
}

async function responderAula(tema: TemaAula | undefined, local: MotorPedagogicoLocal) {
  switch (tema) {
    case 'MALESTAR':
      return 'Ante el llanto, la frustración o el bloqueo, haz una pausa. Ofrece ayuda con pocas palabras y deja tiempo para responder.';
    case 'PAUSA':
      return 'Ofrece una pausa o un espacio tranquilo. Deja que el estudiante elija y acuerden una señal para retomar la actividad.';
    case undefined:
      return '¿Puedes precisar qué sucede en el aula y qué apoyo necesita el estudiante en ese momento?';
    default:
      return sugerencia(await consultarMotor(local, tema));
  }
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
    const tema = await this.perfiles.conDocente(adulto, id, async repo => {
      const directo = temaDeAula(consulta);
      // Solo una petición explícita de pauta permite consultar las pautas autorizadas de este perfil.
      const pidePauta = /^(?:que|cual) (?:es la )?pauta(?: de aula)?(?: puedo (?:usar|probar|aplicar))?$/.test(normalizar(consulta));
      if (directo || !pidePauta) return directo;
      const pautas = await repo.pautas(id);
      const temas = new Set(pautas.map(p => temaDeAula(p.pauta)).filter(t => t !== undefined));
      return temas.size === 1 ? [...temas][0] : undefined;
    });
    const respuesta = await responderAula(tema, this.local);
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
