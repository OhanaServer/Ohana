import { randomBytes } from 'node:crypto';
import { after, before } from 'node:test';

// El proceso que reinicia Nest en la suite ABC conserva la misma clave temporal.
export function claveDePrueba() {
  const previa = process.env.OHANA_JWT_SECRET;
  before(() => { process.env.OHANA_JWT_SECRET = randomBytes(32).toString('base64'); });
  after(() => {
    if (previa === undefined) delete process.env.OHANA_JWT_SECRET;
    else process.env.OHANA_JWT_SECRET = previa;
  });
}
