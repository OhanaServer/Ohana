import { Injectable } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { ErrorDominio } from '../entities/errores';
import type { VozLocalPort } from '../ports/output';

@Injectable()
export class VozLocal implements VozLocalPort {
  private activos = 0;

  reconocer(pcm: Buffer, cancelacion: AbortSignal): Promise<unknown> {
    cancelacion.throwIfAborted();
    const { VOSK_LIBRARY, VOSK_MODEL, SystemRoot } = process.env;
    if (!VOSK_LIBRARY || !VOSK_MODEL || !isAbsolute(VOSK_LIBRARY) || !isAbsolute(VOSK_MODEL) || this.activos >= 2) {
      throw new ErrorDominio('indisponible');
    }
    // Proceso local desechable. Al abortar se libera también la memoria del decodificador nativo.
    const hijo = spawn(process.execPath, [join(__dirname, 'vosk.js')], {
      env: { VOSK_LIBRARY, VOSK_MODEL, SystemRoot }, windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'], signal: cancelacion, killSignal: 'SIGKILL',
    });
    this.activos++;
    return new Promise<unknown>((resolve, reject) => {
      const fallo = () => reject(new ErrorDominio('indisponible'));
      let resultado = '';
      hijo.once('error', fallo);
      hijo.stdin.once('error', fallo);
      hijo.stdout.once('error', fallo);
      hijo.stdout.on('data', (trozo: Buffer) => { resultado += trozo.toString('utf8'); });
      hijo.once('close', codigo => {
        this.activos--;
        if (codigo !== 0 || cancelacion.aborted) return fallo();
        try { resolve(JSON.parse(resultado) as unknown); } catch { fallo(); }
      });
      hijo.stdin.end(pcm);
    });
  }
}
