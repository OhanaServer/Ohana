import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { antecedentes, conductas, consecuencias, vozPcm, type Adulto } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import { VOZ_LOCAL, type VozLocalPort } from '../ports/output';
import { PerfilesService } from './perfiles.service';

const accion = z.strictObject({
  antecedente: z.enum(antecedentes), conducta: z.enum(conductas), consecuencia: z.enum(consecuencias),
});

// El límite incluye la lectura. Un adaptador que ignore la señal tampoco puede retener audio utilizable.
export async function procesarVoz(fuente: NodeJS.ReadableStream, voz: VozLocalPort, desconexion: AbortSignal,
  plazoMs = 10000) {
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
    return await new Promise<z.infer<typeof accion>>((resolve, reject) => {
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
        void Promise.resolve().then(() => voz.reconocer(pcm.subarray(0, usados), control.signal))
          .then(resultado => {
            const datos = accion.safeParse(resultado);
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

  async procesar(adulto: Adulto, id: string, fuente: NodeJS.ReadableStream, desconexion: AbortSignal) {
    await this.perfiles.conDocente(adulto, id, () => Promise.resolve());
    const abc = await procesarVoz(fuente, this.voz, desconexion);
    return this.perfiles.conDocente(adulto, id, () => Promise.resolve({
      student_id: id, abc, requiereValidacionHumana: true, registrado: false,
    }));
  }
}
