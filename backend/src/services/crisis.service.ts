import { Inject, Injectable } from '@nestjs/common';
import { ErrorDominio } from '../entities/errores';
import type { ABC, Adulto, Conteo, Efectividad, Episodio, Paginacion, Recurso, Seleccion } from '../entities/domain';
import { VIDEOS, type AlmacenamientoVideoPort, type CrisisRepository } from '../ports/output';
import { PerfilesService } from './perfiles.service';

const puntos = { SI: 2, PARCIAL: 1, NO: -1 };

export function priorizar(base: readonly Recurso[], valoraciones: readonly Conteo[]) {
  const orden = base.map((recurso, indice) => {
    let suma = 0;
    let total = 0;
    for (const fila of valoraciones) {
      if (fila.tecnica !== recurso.tecnica || fila.efectividad === null) continue;
      suma += puntos[fila.efectividad] * fila.cantidad;
      total += fila.cantidad;
    }
    return { recurso, indice, prioridad: total ? suma / total : 0 };
  });
  return orden.sort((a, b) => b.prioridad - a.prioridad || a.indice - b.indice).map(item => item.recurso);
}

@Injectable()
export class CrisisService {
  constructor(
    private readonly perfiles: PerfilesService,
    @Inject(VIDEOS) private readonly videos: AlmacenamientoVideoPort,
  ) {}

  ayuda() {
    return this.videos.catalogo();
  }

  video(clave: string) {
    const archivo = this.videos.contenido(clave);
    if (!archivo) throw new ErrorDominio('ausente');
    return archivo;
  }

  catalogo(adulto: Adulto, id: string) {
    return this.perfiles.autorizado(adulto, id, 'INTERVENCION', async repo => {
      return priorizar(this.videos.catalogo(), await repo.conteos(id));
    });
  }

  private async obtenerOCrear(repo: CrisisRepository, adulto: Adulto, datos: Seleccion, clave?: string) {
    const { perfilId, antecedente, conducta, consecuencia } = datos;
    const anterior = clave && await repo.reenviado(perfilId, adulto.id, clave);
    if (anterior) {
      if (anterior.antecedente !== antecedente || anterior.conducta !== conducta ||
          anterior.consecuencia !== consecuencia) throw new ErrorDominio('conflicto');
      const recurso = this.videos.catalogo().find(r => r.video === anterior.video);
      if (!recurso) throw new ErrorDominio('ausente');
      return { episodio: anterior, recurso };
    }
    const [recurso] = priorizar(this.videos.catalogo(), await repo.conteos(perfilId));
    if (!recurso) throw new ErrorDominio('ausente');
    return { episodio: await repo.registrar(perfilId, adulto.id, datos, recurso, clave), recurso };
  }

  registrar(adulto: Adulto, datos: Seleccion, clave?: string) {
    return this.perfiles.autorizado(adulto, datos.perfilId, 'INTERVENCION', async repo => {
      const { episodio, recurso } = await this.obtenerOCrear(repo, adulto, datos, clave);
      return { episodioId: episodio.id, recurso };
    });
  }

  private async cerrarUnaVez(repo: CrisisRepository, episodio: Episodio, valor: Efectividad | null) {
    // Los episodios valorados antes de OH-13 también están cerrados.
    if (episodio.cerradoEn !== null || episodio.efectividad !== null) {
      if (episodio.efectividad !== valor) throw new ErrorDominio('conflicto');
      return episodio;
    }
    const cerrado = await repo.cerrar(episodio.perfilId, episodio.id, valor);
    if (!cerrado) throw new ErrorDominio('ausente');
    return cerrado;
  }

  tresToques(adulto: Adulto, perfilId: string, clave: string, datos: ABC, valor: Efectividad | null) {
    // Un solo bloqueo y transacción para el reenvío, incluso si POST /crisis ya abrió el episodio.
    return this.perfiles.autorizado(adulto, perfilId, 'INTERVENCION', async repo => {
      const { episodio } = await this.obtenerOCrear(repo, adulto, { ...datos, perfilId }, clave);
      return this.cerrarUnaVez(repo, episodio, valor);
    });
  }

  cerrar(adulto: Adulto, perfilId: string, id: string, valor: Efectividad | null) {
    return this.perfiles.autorizado(adulto, perfilId, 'INTERVENCION', async repo => {
      const episodio = await repo.buscar(perfilId, id);
      if (!episodio || episodio.autorId !== adulto.id) throw new ErrorDominio('ausente');
      return this.cerrarUnaVez(repo, episodio, valor);
    });
  }

  reporteBasico(adulto: Adulto, id: string) {
    return this.perfiles.autorizado(adulto, id, 'HISTORIAL', repo => repo.reporteBasico(id));
  }

  historial(adulto: Adulto, id: string, { limite, desde }: Paginacion) {
    return this.perfiles.autorizado(adulto, id, 'HISTORIAL', async repo => {
      return repo.historial(id, limite, desde);
    });
  }
}
