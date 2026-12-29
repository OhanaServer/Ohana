import { Injectable } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { ErrorDominio } from '../entities/errores';
import type { VozLocalPort } from '../ports/output';

// El reconocedor solo devuelve un objeto ABC de tres campos o null.
const maxBytesSalida = 1024;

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
      env: { VOSK_LIBRARY, VOSK_MODEL, ...(SystemRoot !== undefined && { SystemRoot }) }, windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'], signal: cancelacion, killSignal: 'SIGKILL',
    });
    this.activos++;
    return new Promise<unknown>((resolve, reject) => {
      const fallo = () => reject(new ErrorDominio('indisponible'));
      let resultado = '';
      let bytes = 0;
      hijo.once('error', fallo);
      hijo.stdin.once('error', fallo);
      hijo.stdout.once('error', fallo);
      hijo.stdout.on('data', (trozo: Buffer) => {
        bytes += trozo.length;
        if (bytes > maxBytesSalida) {
          hijo.stdout.destroy();
          hijo.kill('SIGKILL');
          return fallo();
        }
        resultado += trozo.toString('utf8');
      });
      hijo.once('close', codigo => {
        this.activos--;
        if (codigo !== 0 || cancelacion.aborted || bytes > maxBytesSalida) return fallo();
        try { resolve(JSON.parse(resultado) as unknown); } catch { fallo(); }
      });
      hijo.stdin.end(pcm);
    });
  }
}
