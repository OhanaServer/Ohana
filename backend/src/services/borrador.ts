import { z } from 'zod';
import type { Categoria, Grado } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';

const documentos = 'https://educacion.gob.ec/wp-content/uploads/downloads/';
const referencias = [
  {
    tema: 'LOEI', fuente: 'Ley Orgánica de Educación Intercultural, edición consultada de 2024, art. 47',
    url: documentos + '2024/01/Ley-organica-de-educacion-intercultural-LOEI-reformada.pdf#page=49',
    revision: 'Comprobar si el apoyo facilita la participación y reduce una barrera del entorno.',
  },
  {
    tema: 'DIAC', fuente: 'Acuerdo MINEDUC-ME-2016-00122-A codificado, arts. 12 y 13',
    url: documentos + '2022/10/Acuerdo-No-MINEDUC-ME-2016-00122-A_Codificado.pdf#page=6',
    revision: 'Contrastar el ajuste con la planificación individual aplicable y la planificación del aula.',
  },
  {
    tema: 'NEE', fuente: 'Acuerdo MINEDUC-MINEDUC-2023-00084-A, arts. 7 a 9',
    url: documentos + '2023/11/MINEDUC-MINEDUC-2023-00084-A.pdf#page=6',
    revision: 'Revisar la accesibilidad del material y del espacio con el equipo educativo.',
  },
  {
    tema: 'SALUD_MENTAL', fuente: 'Ley Orgánica de Salud Mental, Registro Oficial 471 de 2024, p. 8',
    url: documentos + '2024/07/LEY-ORGANICA-SALUD-MENTAL.pdf#page=8',
    revision: 'Valorar el bienestar en el entorno educativo y mantener el alcance pedagógico.',
  },
] as const;

const observaciones = {
  AMBIENTE: 'En la mayoría de los registros recientes se señaló ruido antes del episodio.',
  TRANSICIONES: 'En la mayoría de los registros recientes se señaló un cambio antes del episodio.',
  TIEMPOS: 'En la mayoría de los registros recientes se señaló una espera antes del episodio.',
};
const propuestas = {
  ESPACIO_TRANQUILO: 'Ofrecer un espacio con menos ruido y dejar que el niño decida si desea usarlo.',
  SECUENCIA_VISUAL: 'Anticipar el cambio con una secuencia visual breve y comprobar si resulta comprensible.',
  TURNO_VISIBLE: 'Probar una señal visual de turno y permitir una pausa durante la espera.',
};

// No se admite prosa del motor, ni siquiera junto a una opción válida.
const salida = z.strictObject({ ajuste: z.enum(['ESPACIO_TRANQUILO', 'SECUENCIA_VISUAL', 'TURNO_VISIBLE']) });

export function sugerencia(respuesta: unknown) {
  const resultado = salida.safeParse(respuesta);
  if (!resultado.success) throw new ErrorDominio('salida');
  return propuestas[resultado.data.ajuste];
}

export function prepararBorrador(categoria: Categoria, ambito: 'AULA' | 'GENERAL', respuesta: unknown) {
  return {
    estado: 'PENDIENTE_VALIDACION_HUMANA' as const,
    requiereValidacionHumana: true as const,
    exportable: false as const,
    observaciones: [observaciones[categoria]],
    sugerencias: [sugerencia(respuesta)],
    referencias,
    limites: [
      'Requiere validación humana antes de cualquier uso o exportación. Verificar vigencia y pertinencia de las referencias.',
      'Los registros no establecen causas ni permiten diagnosticar o prescribir tratamientos.',
      ambito === 'AULA' ? 'Revisar la propuesta con el docente. Los registros pueden incluir situaciones fuera del aula.'
        : 'Revisar el contexto de cada registro con la familia.',
    ],
  };
}

const adaptaciones = {
  1: {
    objetivo: 'Facilitar el acceso a la actividad con el mismo objetivo del grupo.',
    estrategia: 'Acordar un lugar y materiales accesibles antes de iniciar la actividad.',
    evaluacion: 'Registrar si pudo acceder a la consigna con el apoyo elegido.',
  },
  2: {
    objetivo: 'Mantener el objetivo del grupo y ofrecer distintas formas de participar.',
    estrategia: 'Presentar la tarea en pasos breves y modelar el primero.',
    evaluacion: 'Permitir una respuesta oral, visual o práctica con el mismo criterio de logro.',
  },
  3: {
    objetivo: 'Definir con el DECE una destreza prioritaria y un objetivo individual observable.',
    estrategia: 'Dividir la destreza elegida en pasos y acordar los apoyos para cada uno.',
    evaluacion: 'Acordar un criterio individual y documentar los avances en cada paso.',
  },
};

export function prepararDiac(grado: Grado, borrador: ReturnType<typeof prepararBorrador>, respaldoLocal: boolean) {
  return {
    ...borrador, grado, editable: true, aprobado: false, respaldoLocal,
    campos: { ...adaptaciones[grado], apoyo: borrador.sugerencias[0]! },
  };
}
