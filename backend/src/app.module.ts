import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { configurarJwt, JwtStrategy } from './auth/jwt.strategy';
import { CrisisController } from './controllers/crisis.controller';
import { ErroresHttp } from './controllers/errores';
import { SesionGuard } from './controllers/http';
import { IdentidadController } from './controllers/identidad.controller';
import { PerfilesController } from './controllers/perfiles.controller';
import { OpenApiController } from './controllers/openapi.controller';
import { IDENTIDAD, TOKENS, TRANSACCIONES, VIDEOS } from './ports/output';
import { CatalogoLocal } from './repositories/catalogo.local';
import { Database, PgTransacciones } from './repositories/database';
import { PgIdentidad } from './repositories/identidad.repository';
import { CrisisService } from './services/crisis.service';
import { IdentidadService } from './services/identidad.service';
import { PerfilesService } from './services/perfiles.service';

@Module({
  imports: [JwtModule.registerAsync({ useFactory: configurarJwt })],
  controllers: [CrisisController, IdentidadController, PerfilesController, OpenApiController],
  providers: [
    Database, CrisisService, IdentidadService, PerfilesService,
    { provide: IDENTIDAD, useClass: PgIdentidad },
    { provide: TOKENS, useClass: JwtStrategy },
    { provide: TRANSACCIONES, useClass: PgTransacciones },
    { provide: VIDEOS, useClass: CatalogoLocal },
    { provide: APP_GUARD, useClass: SesionGuard },
    { provide: APP_FILTER, useClass: ErroresHttp },
  ],
})
export class AppModule {}
