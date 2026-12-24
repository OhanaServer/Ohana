import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pagina, Seleccion } from '../dtos/requests';
import type { Adulto, Conteo, Efectividad, Episodio, Recurso } from '../entities/domain';
import { VIDEOS, type AlmacenamientoVideoPort } from '../ports/output';
import { aviso, PerfilesService } from './perfiles.service';

const puntos = { SI: 2, PARCIAL: 1, NO: -1 };

export function priorizar(base: readonly Recurso[], valoraciones: Conteo[]) {
  const orden = base.map(recurso => {
    let suma = 0;
    let total = 0;
    for (const fila of valoraciones) {
      if (fila.tecnica !== recurso.tecnica) continue;
      suma += puntos[fila.efectividad] * fila.cantidad;
      total += fila.cantidad;
    }
    return { recurso, prioridad: total ? suma / total : 0 };
  });
  return orden.sort((a, b) => b.prioridad - a.prioridad).map(item => item.recurso);
}

function presentar({ tecnica, video, guia }: Recurso) {
  return { tecnica, video: '/api/v1/videos/' + video, guia };
}

function resumen(e: Episodio) {
  return {
    id: e.id, perfilId: e.perfilId, momento: e.momento,
    antecedente: e.antecedente, conducta: e.conducta, consecuencia: e.consecuencia,
    tecnica: e.tecnica, video: '/api/v1/videos/' + e.video,
    efectividad: e.efectividad, valoradaEn: e.valoradaEn,
  };
}

@Injectable()
export class CrisisService {
  constructor(
    private readonly perfiles: PerfilesService,
    @Inject(VIDEOS) private readonly videos: AlmacenamientoVideoPort,
  ) {}

  ayuda() {
    return { recursos: this.videos.catalogo().map(presentar), aviso };
  }

  video(clave: string) {
    const archivo = this.videos.contenido(clave);
    if (!archivo) throw new NotFoundException();
    return archivo;
  }

  catalogo(adulto: Adulto, id: string) {
    return this.perfiles.autorizado(adulto, id, 'INTERVENCION', async repo => {
      const recursos = priorizar(this.videos.catalogo(), await repo.conteos(id));
      return { recursos: recursos.map(presentar), aviso };
    });
  }

  registrar(adulto: Adulto, datos: Seleccion, clave?: string) {
    const { perfilId, antecedente, conducta, consecuencia } = datos;
    return this.perfiles.autorizado(adulto, perfilId, 'INTERVENCION', async repo => {
      const anterior = clave && await repo.reenviado(perfilId, adulto.id, clave);
      if (anterior) {
        if (anterior.antecedente !== antecedente || anterior.conducta !== conducta ||
            anterior.consecuencia !== consecuencia) throw new ConflictException();
        const recurso = this.videos.catalogo().find(r => r.video === anterior.video);
        if (!recurso) throw new NotFoundException();
        return { episodioId: anterior.id, ...presentar(recurso), aviso };
      }
      const [primero] = priorizar(this.videos.catalogo(), await repo.conteos(perfilId));
      if (!primero) throw new NotFoundException();
      const episodio = await repo.registrar(perfilId, adulto.id, datos, primero, clave);
      return { episodioId: episodio.id, ...presentar(primero), aviso };
    });
  }

  valorar(adulto: Adulto, perfilId: string, id: string, valor: Efectividad) {
    return this.perfiles.autorizado(adulto, perfilId, 'INTERVENCION', async repo => {
      const episodio = await repo.buscar(perfilId, id);
      if (!episodio || episodio.autorId !== adulto.id) throw new NotFoundException();
      if (episodio.efectividad && episodio.efectividad !== valor) throw new ConflictException();
      const resultado = episodio.efectividad ? episodio : await repo.valorar(perfilId, id, valor);
      return { episodio: resumen(resultado), aviso };
    });
  }

  historial(adulto: Adulto, id: string, pagina: Pagina) {
    const limite = Number(pagina.limite ?? 25);
    const desde = Number(pagina.desde ?? 0);
    return this.perfiles.autorizado(adulto, id, 'HISTORIAL', async repo => {
      const episodios = await repo.historial(id, limite, desde);
      return { episodios: episodios.map(resumen), limite, desde, aviso };
    });
  }
}
