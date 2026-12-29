import { z } from 'zod';
import { antecedentes, type Categoria } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';

const muestra = z.array(z.strictObject({ antecedente: z.enum(antecedentes) })).min(3).max(20);
const categorias = { RUIDO: 'AMBIENTE', CAMBIO: 'TRANSICIONES', ESPERA: 'TIEMPOS' } as const;

// El motor recibe un único valor categórico. Nunca se serializa la fila original.
export function anonimizar(filas: unknown): Categoria {
  const datos = muestra.safeParse(filas);
  if (!datos.success) throw new ErrorDominio('riesgo');
  const frecuencia = { RUIDO: 0, CAMBIO: 0, ESPERA: 0, OTRO: 0 };
  for (const { antecedente } of datos.data) frecuencia[antecedente]++;
  // Umbral conservador del piloto: tres repeticiones y mayoría estricta.
  for (const clave of antecedentes) {
    if (clave !== 'OTRO' && frecuencia[clave] >= 3 && frecuencia[clave] > datos.data.length / 2) {
      return categorias[clave];
    }
  }
  throw new ErrorDominio('riesgo');
}
