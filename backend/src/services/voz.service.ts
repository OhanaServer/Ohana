import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { textoAula } from '../dtos/requests';
import { antecedentes, conductas, consecuencias, vozPcm, type Adulto } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import { VOZ_LOCAL, type VozLocalPort } from '../ports/output';
import { PerfilesService } from './perfiles.service';

const accion = z.strictObject({
  antecedente: z.enum(antecedentes), conducta: z.enum(conductas), consecuencia: z.enum(consecuencias),
});
const dictado = z.strictObject({ texto: textoAula });

// El límite incluye la lectura. Un adaptador que ignore la señal tampoco puede retener audio utilizable.
export async function procesarVoz(fuente: NodeJS.ReadableStream, voz: VozLocalPort, desconexion: AbortSignal,
  plazoMs = 10000, modo?: 'libre') {
  const esquema = modo === 'libre' ? dictado : accion;
  const control = new AbortController();
  const pcm = Buffer.alloc(vozPcm.bytesMaximos);
  let usados = 0;
  let alRecibir: ((trozo: Buffer) => void) | undefined;
  let alFallar: (() => void) | undefined;
  let alTerminar: (() => void) | undefined;
  const cancelar = () => control.abort();
  const timer = setTimeout(cancelar, plazoMs);
  desconexion.addEventListener('abort', cancelar, { once: true });
  try {
    if (desconexion.aborted) throw new ErrorDominio('indisponible');
    return await new Promise<z.infer<typeof esquema>>((resolve, reject) => {
      const fallo = () => reject(new ErrorDominio('indisponible'));
      control.signal.addEventListener('abort', () => {
        fuente.pause();
        pcm.fill(0);
        fallo();
      }, { once: true });
      alFallar = fallo;
      alTerminar = () => {
        if (control.signal.aborted) return;
        if (!usados || usados % 2) return reject(new ErrorDominio('datos'));
        void Promise.resolve().then(() => voz.reconocer(pcm.subarray(0, usados), control.signal, modo))
          .then(resultado => {
            const datos = esquema.safeParse(resultado);
            if (!datos.success) return reject(new ErrorDominio('riesgo'));
            resolve(datos.data);
          }).catch(fallo);
      };
      alRecibir = (trozo: Buffer) => {
        try {
          if (control.signal.aborted) return;
          if (usados + trozo.length > pcm.length) {
            reject(new ErrorDominio('exceso'));
            cancelar();
            return;
          }
          usados += trozo.copy(pcm, usados);
        } finally {
          trozo.fill(0);
        }
      };
      fuente.once('error', alFallar);
      fuente.once('end', alTerminar);
      fuente.on('data', alRecibir);
    });
  } finally {
    if (alRecibir) fuente.off('data', alRecibir);
    if (alFallar) fuente.off('error', alFallar);
    if (alTerminar) fuente.off('end', alTerminar);
    pcm.fill(0);
    cancelar();
    clearTimeout(timer);
    desconexion.removeEventListener('abort', cancelar);
  }
}

@Injectable()
export class VozService {
  constructor(private readonly perfiles: PerfilesService, @Inject(VOZ_LOCAL) private readonly voz: VozLocalPort) {}

  async procesar(adulto: Adulto, id: string, fuente: NodeJS.ReadableStream, desconexion: AbortSignal, modo?: 'libre') {
    // Liberar la transacción durante el dictado y revalidar antes de entregar el resultado.
    if (modo === 'libre') await this.perfiles.conAccesoAula(adulto, id, () => Promise.resolve());
    else await this.perfiles.conDocente(adulto, id, () => Promise.resolve());
    const resultado = await procesarVoz(fuente, this.voz, desconexion, undefined, modo);
    if ('texto' in resultado) {
      return this.perfiles.conAccesoAula(adulto, id, () => Promise.resolve({
        student_id: id, texto: resultado.texto, editable: true, registrado: false,
      }));
    }
    return this.perfiles.conDocente(adulto, id, () => Promise.resolve({
      student_id: id, abc: resultado, requiereValidacionHumana: true, registrado: false,
    }));
  }
}
