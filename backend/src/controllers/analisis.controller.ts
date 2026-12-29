import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { analisis, permisoAnalisis, sinParametros, uuid } from '../dtos/requests';
import type { Adulto } from '../entities/domain';
import { AnalisisService } from '../services/analisis.service';
import { avisoAnalisis, avisoAnalisisExterno, PerfilesService } from '../services/perfiles.service';
import { Sesion, validar } from './http';

@Controller('ninos/:id')
export class AnalisisController {
  constructor(private readonly perfiles: PerfilesService, private readonly servicio: AnalisisService) {}

  @Get('consentimiento-analisis')
  async consultar(@Sesion() adulto: Adulto, @Param('id') id: string) {
    const decisiones = await this.perfiles.decisionesAnalisis(adulto, validar(uuid, id), 'ANALISIS_LOCAL');
    return { aviso: avisoAnalisis, decisiones };
  }

  @Post('consentimiento-analisis')
  async decidir(@Sesion() adulto: Adulto, @Param('id') id: string, @Body() body: unknown) {
    const constancia = await this.perfiles.decidirAnalisis(
      adulto, validar(uuid, id), validar(permisoAnalisis, body), 'ANALISIS_LOCAL',
    );
    return { aviso: avisoAnalisis, constancia };
  }

  @Get('consentimiento-analisis-externo')
  async consultarExterno(@Sesion() adulto: Adulto, @Param('id') id: string) {
    const decisiones = await this.perfiles.decisionesAnalisis(adulto, validar(uuid, id), 'ANALISIS_EXTERNO_IA');
    return { aviso: avisoAnalisisExterno, decisiones };
  }

  @Post('consentimiento-analisis-externo')
  async decidirExterno(@Sesion() adulto: Adulto, @Param('id') id: string, @Body() body: unknown) {
    const constancia = await this.perfiles.decidirAnalisis(
      adulto, validar(uuid, id), validar(permisoAnalisis, body), 'ANALISIS_EXTERNO_IA',
    );
    return { aviso: avisoAnalisisExterno, constancia };
  }

  @Post('analisis') @HttpCode(200)
  async generar(@Sesion() adulto: Adulto, @Param('id') id: string, @Body() body: unknown, @Query() query: unknown) {
    validar(sinParametros, query);
    const { ambito } = validar(analisis, body);
    const borrador = await this.servicio.generar(adulto, validar(uuid, id), ambito);
    console.info({ evento: this.servicio.finalidad, resultado: borrador.estado });
    return borrador;
  }
}
