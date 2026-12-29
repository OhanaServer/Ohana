import { createRequire } from 'node:module';

// Solo para comprobar el adaptador real con el modelo local. Nunca se usa el micrófono.
export function vozSintetica() {
  const cargar = createRequire(__filename);
  const sintetizador = cargar('mespeak') as {
    loadConfig(config: unknown): void;
    loadVoice(voz: unknown): void;
    speak(texto: string, opciones: { rawdata: 'buffer'; speed: number }): ArrayBuffer;
  };
  sintetizador.loadConfig(cargar('mespeak/src/mespeak_config.json'));
  sintetizador.loadVoice(cargar('mespeak/voices/es.json'));
  const wav = Buffer.from(sintetizador.speak('ruido llanto pausa', { rawdata: 'buffer', speed: 135 }));
  try {
    const hz = wav.readUInt32LE(24);
    const pcm = Buffer.alloc(2 * Math.floor((wav.length - 44) / 2 * 16000 / hz));
    for (let i = 0; i < pcm.length; i += 2) {
      pcm.writeInt16LE(wav.readInt16LE(44 + 2 * Math.floor(i / 2 * hz / 16000)), i);
    }
    return pcm;
  } finally {
    wav.fill(0);
  }
}
