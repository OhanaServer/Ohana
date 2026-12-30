import { load } from 'koffi';
import { vozPcm, type ABC } from '../entities/domain';

const antes = new Map<string, ABC['antecedente']>([
  ['ruido', 'RUIDO'], ['cambio', 'CAMBIO'], ['espera', 'ESPERA'], ['otro', 'OTRO'],
]);
const durante = new Map<string, ABC['conducta']>([
  ['llanto', 'LLANTO'], ['se cubre los oídos', 'SE_CUBRE_LOS_OIDOS'], ['se aleja', 'SE_ALEJA'], ['otra', 'OTRA'],
]);
const despues = new Map<string, ABC['consecuencia']>([
  ['pausa', 'PAUSA'], ['menos ruido', 'MENOS_RUIDO'], ['acompañamiento', 'ACOMPANAMIENTO'], ['otra', 'OTRA'],
]);

// El modo de crisis solo devuelve una selección ABC completa o null.
const comandos = new Map<string, ABC>();
for (const [a, antecedente] of antes) {
  for (const [b, conducta] of durante) {
    for (const [c, consecuencia] of despues) {
      comandos.set([a, b, c].join(' '), { antecedente, conducta, consecuencia });
    }
  }
}

function reconocer(audio: Buffer, libre: boolean) {
  const lib = load(process.env.VOSK_LIBRARY!);
  lib.func('void vosk_set_log_level(int)')(-1);
  const modelo: unknown = lib.func('void *vosk_model_new(const char *)')(process.env.VOSK_MODEL);
  if (!modelo) throw new Error();
  try {
    const motor: unknown = libre
      ? lib.func('void *vosk_recognizer_new(void *, float)')(modelo, vozPcm.hz)
      : lib.func('void *vosk_recognizer_new_grm(void *, float, const char *)')(
        modelo, vozPcm.hz, JSON.stringify([...comandos.keys(), '[unk]']));
    if (!motor) throw new Error();
    try {
      const aceptar = lib.func('int vosk_recognizer_accept_waveform(void *, const void *, int)');
      if (aceptar(motor, audio, audio.length) === -1) throw new Error();
      const json: unknown = lib.func('const char *vosk_recognizer_final_result(void *)')(motor);
      if (typeof json !== 'string') throw new Error();
      const datos: unknown = JSON.parse(json);
      if (datos && typeof datos === 'object' && 'text' in datos && typeof datos.text === 'string') {
        return libre ? { texto: datos.text } : comandos.get(datos.text) ?? null;
      }
      return null;
    } finally {
      lib.func('void vosk_recognizer_free(void *)')(motor);
    }
  } finally {
    lib.func('void vosk_model_free(void *)')(modelo);
  }
}

function ejecutar() {
  const pcm = Buffer.alloc(vozPcm.bytesMaximos);
  let longitud = 0;
  process.stdin.on('data', (parte: Buffer) => {
    try {
      if (longitud + parte.length > pcm.length) {
        pcm.fill(0);
        process.exitCode = 1;
        process.stdin.destroy();
        return;
      }
      longitud += parte.copy(pcm, longitud);
    } finally {
      parte.fill(0);
    }
  });
  process.stdin.once('end', () => {
    try {
      process.stdout.write(JSON.stringify(reconocer(pcm.subarray(0, longitud), process.argv[2] === 'libre')));
    } catch {
      process.exitCode = 1;
    } finally {
      pcm.fill(0);
    }
  });
}

if (require.main === module) ejecutar();
