import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import {
  analisis, chat, diac, observacion, pagina, permisoAnalisis, sinParametros, uuid, validacionDiac,
} from '../dtos/requests';
import type { Adulto } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import { AUDITORIA, type AuditoriaPort } from '../ports/output';
import { AnalisisService } from '../services/analisis.service';
import { avisoAnalisis, avisoAnalisisExterno, PerfilesService } from '../services/perfiles.service';
import { registrarAuditoriaSeguro, Sesion, validar } from './http';

@Controller('ninos/:id')
export class AnalisisController {
  constructor(
    private readonly perfiles: PerfilesService,
    private readonly servicio: AnalisisService,
    @Inject(AUDITORIA) private readonly auditoria: AuditoriaPort,
  ) {}

  @Post('observaciones')
  registrarObservacion(@Sesion() adulto: Adulto, @Param('id') id: string, @Body() body: unknown, @Query() query: unknown) {
    validar(sinParametros, query);
    return this.perfiles.crearObservacion(adulto, validar(uuid, id), validar(observacion, body).texto);
  }

  @Get('observaciones')
  async listarObservaciones(@Sesion() adulto: Adulto, @Param('id') id: string, @Query() query: unknown) {
    const { limite = '25', desde = '0' } = validar(pagina, query);
    const observaciones = await this.perfiles.observaciones(adulto, validar(uuid, id), {
      limite: Number(limite), desde: Number(desde),
    });
    return { observaciones };
  }

  @Get('expedientes')
  async listarExpedientes(@Sesion() adulto: Adulto, @Param('id') id: string, @Query() query: unknown) {
    validar(sinParametros, query);
    return { expedientes: await this.perfiles.expedientes(adulto, validar(uuid, id)) };
  }

  @Post('diac/validar')
  async validarDiac(@Sesion() adulto: Adulto, @Param('id') id: string, @Body() body: unknown, @Query() query: unknown) {
    if (adulto.rol !== 'DECE_INCLUSION') throw new ErrorDominio('permiso');
    validar(sinParametros, query);
    const resultado = await this.perfiles.validarDiac(adulto, validar(uuid, id), validar(validacionDiac, body));
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'ACCESO_DIAC', resultado: 'PERMITIDO', actor: adulto });
    return resultado;
  }

  @Post('chat') @HttpCode(200)
  consultarAula(@Sesion() adulto: Adulto, @Param('id') id: string, @Body() body: unknown, @Query() query: unknown) {
    validar(sinParametros, query);
    return this.servicio.chat(adulto, validar(uuid, id), validar(chat, body).consulta);
  }

  @Post('diac') @HttpCode(200)
  async prepararDiac(@Sesion() adulto: Adulto, @Param('id') id: string, @Body() body: unknown, @Query() query: unknown) {
    validar(sinParametros, query);
    const { expedienteId, grado } = validar(diac, body);
    const borrador = await this.servicio.diac(adulto, validar(uuid, id), expedienteId, grado);
    console.info({ evento: 'DIAC', resultado: borrador.estado, respaldoLocal: borrador.respaldoLocal });
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'ACCESO_DIAC', resultado: 'PERMITIDO', actor: adulto });
    return { ...borrador, expedienteId };
  }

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
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'DECISION_ANALISIS', resultado: 'PERMITIDO', actor: adulto });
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
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'DECISION_ANALISIS', resultado: 'PERMITIDO', actor: adulto });
    return { aviso: avisoAnalisisExterno, constancia };
  }

  @Post('analisis') @HttpCode(200)
  async generar(@Sesion() adulto: Adulto, @Param('id') id: string, @Body() body: unknown, @Query() query: unknown) {
    validar(sinParametros, query);
    const { ambito } = validar(analisis, body);
    const borrador = await this.servicio.generar(adulto, validar(uuid, id), ambito);
    console.info({ evento: this.servicio.finalidad, resultado: borrador.estado });
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'ACCESO_ANALISIS', resultado: 'PERMITIDO', actor: adulto });
    return borrador;
  }
}
