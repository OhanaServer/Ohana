import { Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AlmacenamientoVideoPort } from '../ports/output';

const recursos = [
  { tecnica: 'CIRCULO', video: 'circulo.mp4', guia: 'Ofrece mirar el círculo en silencio. Haz una pausa si lo prefiere.' },
  { tecnica: 'HORIZONTE', video: 'horizonte.mp4', guia: 'Invita a observar el horizonte. Deja que elija si quiere continuar.' },
] as const;

@Injectable()
export class CatalogoLocal implements AlmacenamientoVideoPort {
  private readonly archivos = new Map<string, Buffer>(
    recursos.map(({ video }) => [video, readFileSync(join(__dirname, '../../../assets', video))]),
  );

  catalogo() { return recursos; }
  contenido(clave: string) { return this.archivos.get(clave); }
}
