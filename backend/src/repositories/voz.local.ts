import { Injectable } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { ErrorDominio } from '../entities/errores';
import type { VozLocalPort } from '../ports/output';

// El dictado admite hasta 2000 caracteres UTF-8 y el envoltorio JSON.
const maxBytesABC = 1024;
const maxBytesDictado = 8192;

@Injectable()
export class VozLocal implements VozLocalPort {
  private activos = 0;

  reconocer(pcm: Buffer, cancelacion: AbortSignal, modo?: 'libre'): Promise<unknown> {
    cancelacion.throwIfAborted();
    const { VOSK_LIBRARY, VOSK_MODEL, SystemRoot } = process.env;
    if (!VOSK_LIBRARY || !VOSK_MODEL || !isAbsolute(VOSK_LIBRARY) || !isAbsolute(VOSK_MODEL) || this.activos >= 2) {
      throw new ErrorDominio('indisponible');
    }
    // Proceso local desechable. Al abortar se libera también la memoria del decodificador nativo.
    const args = [join(__dirname, 'vosk.js')];
    if (modo === 'libre') args.push('libre');
    const hijo = spawn(process.execPath, args, {
      env: { VOSK_LIBRARY, VOSK_MODEL, ...(SystemRoot !== undefined && { SystemRoot }) }, windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'], signal: cancelacion, killSignal: 'SIGKILL',
    });
    this.activos++;
    return new Promise<unknown>((resolve, reject) => {
      // Decodificar una sola vez para conservar tildes divididas entre dos lecturas.
      const salida = Buffer.alloc(modo === 'libre' ? maxBytesDictado : maxBytesABC);
      const fallo = () => {
        salida.fill(0);
        reject(new ErrorDominio('indisponible'));
      };
      let bytes = 0;
      hijo.once('error', fallo);
      hijo.stdin.once('error', fallo);
      hijo.stdout.once('error', fallo);
      hijo.stdout.on('data', (trozo: Buffer) => {
        try {
          if (bytes + trozo.length > salida.length) {
            hijo.stdout.destroy();
            hijo.kill('SIGKILL');
            return fallo();
          }
          bytes += trozo.copy(salida, bytes);
        } finally {
          trozo.fill(0);
        }
      });
      hijo.once('close', codigo => {
        this.activos--;
        if (codigo !== 0 || cancelacion.aborted) return fallo();
        try {
          resolve(JSON.parse(salida.toString('utf8', 0, bytes)) as unknown);
        } catch {
          fallo();
        } finally {
          salida.fill(0);
        }
      });
      hijo.stdin.end(pcm);
    });
  }
}
