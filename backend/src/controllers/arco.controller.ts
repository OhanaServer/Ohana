import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { consultaAuditoria, supresionArco, uuid } from '../dtos/requests';
import type { Adulto } from '../entities/domain';
import { ArcoService } from '../services/arco.service';
import { Sesion, validar } from './http';

@Controller()
export class ArcoController {
  constructor(private readonly arco: ArcoService) {}

  @Get('auditoria')
  @Header('Cache-Control', 'no-store')
  async listar(@Sesion() adulto: Adulto, @Query() query: unknown) {
    const { limite = '25', desde = '0', referencia } = validar(consultaAuditoria, query);
    const numLimite = Number(limite);
    const numDesde = Number(desde);
    const registros = await this.arco.listarAuditoria(adulto, { limite: numLimite, desde: numDesde, referencia });
    return { registros, limite: numLimite, desde: numDesde };
  }

  @Post('ninos/:id/supresion-arco')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  suprimir(@Sesion() adulto: Adulto, @Param('id') id: string, @Body() body: unknown) {
    validar(supresionArco, body);
    return this.arco.suprimir(adulto, validar(uuid, id));
  }
}
