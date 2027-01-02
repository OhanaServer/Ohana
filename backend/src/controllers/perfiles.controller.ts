import { Body, Controller, Get, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { consentimiento, consultaPerfil, nuevoPerfil, perfil, uuid } from '../dtos/requests';
import type { Adulto } from '../entities/domain';
import { AUDITORIA, type AuditoriaPort } from '../ports/output';
import { aviso, PerfilesService } from '../services/perfiles.service';
import { Publico, registrarAuditoriaSeguro, Sesion, validar } from './http';

@Controller()
export class PerfilesController {
  constructor(
    private readonly perfiles: PerfilesService,
    @Inject(AUDITORIA) private readonly auditoria: AuditoriaPort,
  ) {}

  @Publico() @Get('avisos')
  aviso() { return aviso; }

  @Get('ninos')
  async listar(@Sesion() adulto: Adulto) {
    return { perfiles: await this.perfiles.listar(adulto), aviso };
  }

  @Post('ninos')
  async crear(@Sesion() adulto: Adulto, @Body() body: unknown) {
    return { perfil: await this.perfiles.crear(adulto, validar(nuevoPerfil, body)), aviso };
  }

  @Get('ninos/:id')
  async consultar(@Sesion() adulto: Adulto, @Param('id') id: string) {
    const ficha = await this.perfiles.consultar(adulto, validar(uuid, id));
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'ACCESO_PERFIL', resultado: 'PERMITIDO', actor: adulto });
    return { perfil: ficha, aviso };
  }

  @Put('ninos/:id')
  async actualizar(@Sesion() adulto: Adulto, @Param('id') id: string, @Body() body: unknown) {
    return { perfil: await this.perfiles.actualizar(adulto, validar(uuid, id), validar(perfil, body)), aviso };
  }

  @Get('autorizaciones')
  autorizaciones(@Sesion() adulto: Adulto, @Query() query: unknown) {
    const { perfilId } = validar(consultaPerfil, query);
    return this.perfiles.autorizaciones(adulto, perfilId);
  }

  @Get('ninos/:id/pautas')
  async pautas(@Sesion() adulto: Adulto, @Param('id') id: string) {
    return { pautas: await this.perfiles.pautas(adulto, validar(uuid, id)) };
  }

  @Get('consentimientos')
  async decisiones(@Sesion() adulto: Adulto, @Query() query: unknown) {
    const { perfilId } = validar(consultaPerfil, query);
    return { decisiones: await this.perfiles.decisiones(adulto, perfilId), aviso };
  }

  @Post('consentimientos')
  async decidir(@Sesion() adulto: Adulto, @Body() body: unknown) {
    const constancia = await this.perfiles.decidir(adulto, validar(consentimiento, body));
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'DECISION_CONSENTIMIENTO', resultado: 'PERMITIDO', actor: adulto });
    return { constancia, aviso };
  }
}
