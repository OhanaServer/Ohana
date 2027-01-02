import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { claveImportacion, importacionEstudiantes } from '../dtos/requests';
import type { Adulto } from '../entities/domain';
import { ImportacionesService } from '../services/importaciones.service';
import { Sesion, validar } from './http';

// Flujo en dos pasos exclusivo para DECE_INCLUSION: vista previa sin escritura y confirmación idempotente.
@Controller('importaciones/estudiantes')
export class ImportacionesController {
  constructor(private readonly importaciones: ImportacionesService) {}

  @Post('vista-previa')
  @HttpCode(200)
  previsualizar(@Sesion() adulto: Adulto, @Body() body: unknown) {
    return this.importaciones.previsualizar(adulto, validar(importacionEstudiantes, body));
  }

  @Post('confirmar')
  @HttpCode(201)
  confirmar(
    @Sesion() adulto: Adulto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ) {
    const clave = validar(claveImportacion, idempotencyKey);
    return this.importaciones.confirmar(adulto, clave, validar(importacionEstudiantes, body));
  }
}
