import type { Episodio, Recurso } from '../entities/domain';
import { aviso } from '../services/perfiles.service';

const videoLocal = (clave: string) => '/api/v1/videos/' + clave;

export function recursoHttp({ tecnica, video, guia }: Recurso) {
  return { tecnica, video: videoLocal(video), guia };
}

export function catalogoHttp(recursos: readonly Recurso[]) {
  return { recursos: recursos.map(recursoHttp), aviso };
}

// Enumerar los campos públicos evita enviar autorId o metadatos internos.
export function episodioHttp(e: Episodio) {
  return {
    id: e.id, perfilId: e.perfilId, momento: e.momento,
    antecedente: e.antecedente, conducta: e.conducta, consecuencia: e.consecuencia,
    tecnica: e.tecnica, video: videoLocal(e.video),
    efectividad: e.efectividad, valoradaEn: e.valoradaEn,
  };
}
