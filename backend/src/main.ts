import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppModule } from './app.module';

export async function iniciar(port: number) {
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix('api/v1');
  app.use((_req: IncomingMessage, res: ServerResponse, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.enableShutdownHooks();
  const host = process.env.HOST ?? '127.0.0.1';
  await app.listen(port, host);
  return app;
}

if (require.main === module) {
  iniciar(Number(process.env.PORT ?? 3000))
    .then(async app => console.log('Ohana v1.0.0 · ' + await app.getUrl() + '/api/v1/openapi.json'))
    .catch(() => {
      console.error('No se pudo iniciar Ohana. Revisa OHANA_JWT_SECRET, DATABASE_URL, PORT y el catálogo local.');
      process.exitCode = 1;
    });
}
