import { DatabaseError } from 'pg';
import { leerFilasImportacion } from './repositories/importacion-parser';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { configurarJwt, JwtStrategy } from './auth/jwt.strategy';
import { AnalisisController } from './controllers/analisis.controller';
import { CrisisController } from './controllers/crisis.controller';
import { DirectorioController } from './controllers/directorio.controller';
import { DocumentosController } from './controllers/documentos.controller';
import { ErroresHttp } from './controllers/errores';
import { SesionGuard } from './controllers/http';
import { IdentidadController } from './controllers/identidad.controller';
import { ImportacionesController } from './controllers/importaciones.controller';
import { PerfilesController } from './controllers/perfiles.controller';
import { OpenApiController } from './controllers/openapi.controller';
import { VozController } from './controllers/voz.controller';
import {
  DOCUMENTOS_STORAGE, IDENTIDAD, MOTOR_ANALISIS, TOKENS, TRANSACCIONES, VIDEOS, VOZ_LOCAL, ES_ERROR_BD, MOTOR_LOCAL, LEER_FILAS, type MotorConfigurado,
} from './ports/output';
import { VozLocal } from './repositories/voz.local';
import { VozService } from './services/voz.service';
import { GeminiApiAdapter, proveedorIA } from './repositories/gemini-api.adapter';
import { MinioS3Adapter } from './repositories/minio-s3.adapter';
import { MotorPedagogicoLocal } from './repositories/motor-pedagogico.local';
import { AnalisisService } from './services/analisis.service';
import { CatalogoLocal } from './repositories/catalogo.local';
import { Database, PgTransacciones } from './repositories/database';
import { PgIdentidad } from './repositories/identidad.repository';
import { CrisisService } from './services/crisis.service';
import { DirectorioService } from './services/directorio.service';
import { DocumentosService } from './services/documentos.service';
import { IdentidadService } from './services/identidad.service';
import { ImportacionesService } from './services/importaciones.service';
import { PerfilesService } from './services/perfiles.service';

@Module({
  imports: [JwtModule.registerAsync({ useFactory: configurarJwt })],
  controllers: [
    AnalisisController, CrisisController, DirectorioController, DocumentosController,
    IdentidadController, ImportacionesController, PerfilesController, OpenApiController, VozController,
  ],
  providers: [
    Database, CrisisService, DirectorioService, DocumentosService, IdentidadService,
    ImportacionesService, PerfilesService, AnalisisService,
    MotorPedagogicoLocal, VozService,
    { provide: VOZ_LOCAL, useClass: VozLocal },
    {
      provide: MOTOR_ANALISIS,
      useFactory: (): MotorConfigurado =>
        proveedorIA() === 'gemini' ? new GeminiApiAdapter() : new MotorPedagogicoLocal(),
    },
    { provide: MOTOR_LOCAL, useExisting: MotorPedagogicoLocal },
    { provide: ES_ERROR_BD, useValue: (error: unknown) => error instanceof DatabaseError },
    { provide: LEER_FILAS, useValue: leerFilasImportacion },
    // Se instancia vía factory para evitar que Nest intente resolver la interfaz opcional MinioConfig por DI.
    { provide: DOCUMENTOS_STORAGE, useFactory: () => new MinioS3Adapter() },
    { provide: IDENTIDAD, useClass: PgIdentidad },
    { provide: TOKENS, useClass: JwtStrategy },
    { provide: TRANSACCIONES, useClass: PgTransacciones },
    { provide: VIDEOS, useClass: CatalogoLocal },
    { provide: APP_GUARD, useClass: SesionGuard },
    { provide: APP_FILTER, useClass: ErroresHttp },
  ],
})
export class AppModule {}
