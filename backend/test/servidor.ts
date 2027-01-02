import { channel } from 'node:diagnostics_channel';
import { iniciar } from '../src/main';

let llamadas = 0;
for (const name of ['http.client.request.start', 'undici:request:create']) {
  channel(name).subscribe(() => { llamadas++; });
}

async function main() {
  const app = await iniciar(0);
  process.send?.(await app.getUrl());
  process.once('message', () => {
    void app.close().then(() => {
      process.send?.(llamadas);
      process.disconnect();
    });
  });
}

void main();
