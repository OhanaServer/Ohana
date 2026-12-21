import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { Pool } from 'pg';

function pg(command: string, args: string[]) {
  const winBin = [18,17,16,15,14].map(v => `C:/Program Files/PostgreSQL/${v}/bin`)
    .find(dir => existsSync(join(dir, 'pg_ctl.exe')));
  const bin = process.env.PG_BIN ?? winBin ?? '';
  // En Windows el servidor de pg_ctl puede heredar las tuberías del proceso de prueba.
  return execFileSync(join(bin, command), args, {
    windowsHide: true, timeout: 90000, encoding: 'utf8',
    stdio: command === 'pg_ctl' ? 'ignore' : 'pipe',
  });
}

async function puertoLibre() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  server.close();
  await once(server, 'close');
  if (!address || typeof address === 'string') throw new Error('Puerto no disponible');
  return address.port;
}

// Con TEST_DATABASE_URL solo se crea y elimina un esquema aleatorio de prueba.
export async function postgres(): Promise<{ url: string; stop: () => Promise<void> }> {
  const external = process.env.TEST_DATABASE_URL;
  if (external) {
    const pool = new Pool({ connectionString: external });
    const schema = 'ohana_test_' + randomBytes(12).toString('hex');
    const url = new URL(external);
    url.searchParams.set('options', '-c search_path=' + schema);
    await pool.query('CREATE SCHEMA ' + schema);
    return {
      url: url.href,
      stop: async () => {
        try { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); }
        finally { await pool.end(); }
      },
    };
  }

  const port = await puertoLibre();
  const dir = mkdtempSync(join(tmpdir(), 'ohana-pg-'));
  const data = join(dir, 'data');
  const pass = randomBytes(24).toString('hex');
  const pwfile = join(dir, 'pw');
  writeFileSync(pwfile, pass, { mode: 0o600 });
  pg('initdb', ['-D', data, '-U', 'ohana', '--pwfile=' + pwfile, '-A', 'scram-sha-256', '--no-locale', '-E', 'UTF8', '--no-sync']);
  const socket = process.platform === 'win32' ? '' : ` -k "${dir}"`;
  pg('pg_ctl', ['-D', data, '-l', join(dir, 'log'), '-o', `-h 127.0.0.1 -p ${port}${socket}`, '-w', 'start']);
  console.log(pg('postgres', ['--version']).trim());
  return {
    url: `postgresql://ohana:${pass}@127.0.0.1:${port}/postgres`,
    stop: () => {
      pg('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
      if (dirname(dir) === tmpdir()) rmSync(dir, { recursive: true, maxRetries: 3 });
      return Promise.resolve();
    },
  };
}
