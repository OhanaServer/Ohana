import { Body, Controller, Get, Headers, HttpException, Inject, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { cierre, pagina, seleccion, sinParametros, tresToques, uuid, valoracion } from '../dtos/requests';
import type { Adulto } from '../entities/domain';
import { AUDITORIA, type AuditoriaPort } from '../ports/output';
import { CrisisService } from '../services/crisis.service';
import { aviso } from '../services/perfiles.service';
import { catalogoHttp, episodioHttp, recursoHttp } from './crisis.mapper';
import { Publico, registrarAuditoriaSeguro, Sesion, validar } from './http';

@Controller()
export class CrisisController {
  constructor(
    private readonly crisis: CrisisService,
    @Inject(AUDITORIA) private readonly auditoria: AuditoriaPort,
  ) {}

  @Publico() @Get('catalogo')
  ayuda() { return catalogoHttp(this.crisis.ayuda()); }

  @Get('ninos/:id/catalogo')
  async catalogo(@Sesion() adulto: Adulto, @Param('id') id: string) {
    return catalogoHttp(await this.crisis.catalogo(adulto, validar(uuid, id)));
  }

  @Post('crisis')
  async registrar(@Sesion() adulto: Adulto, @Body() body: unknown, @Headers('idempotency-key') clave?: string) {
    const { episodioId, recurso } = await this.crisis.registrar(adulto, validar(seleccion, body),
      validar(uuid.optional(), clave));
    return { episodioId, ...recursoHttp(recurso), aviso };
  }

  @Put('ninos/:id/crisis/:episodioId/valoracion')
  async valorar(@Sesion() adulto: Adulto, @Param('id') id: string, @Param('episodioId') episodio: string,
    @Body() body: unknown) {
    const valorado = await this.crisis.cerrar(adulto, validar(uuid, id), validar(uuid, episodio),
      validar(valoracion, body).efectividad);
    return { episodio: episodioHttp(valorado), aviso };
  }

  @Put('ninos/:id/crisis/tres-toques')
  async tresToques(@Sesion() adulto: Adulto, @Param('id') id: string, @Headers('idempotency-key') clave: string,
    @Body() body: unknown, @Query() query: unknown) {
    validar(sinParametros, query);
    const { efectividad, ...abc } = validar(tresToques, body);
    const cerrado = await this.crisis.tresToques(adulto, validar(uuid, id), validar(uuid, clave), abc, efectividad ?? null);
    return { episodio: { ...episodioHttp(cerrado), cerradoEn: cerrado.cerradoEn }, aviso };
  }

  @Put('ninos/:id/crisis/:episodioId/cierre')
  async cerrar(@Sesion() adulto: Adulto, @Param('id') id: string, @Param('episodioId') episodio: string,
    @Body() body: unknown) {
    const cerrado = await this.crisis.cerrar(adulto, validar(uuid, id), validar(uuid, episodio),
      validar(cierre, body).efectividad ?? null);
    return { episodio: { ...episodioHttp(cerrado), cerradoEn: cerrado.cerradoEn }, aviso };
  }

  @Get('ninos/:id/historial')
  async historial(@Sesion() adulto: Adulto, @Param('id') id: string, @Query() query: unknown) {
    const datos = validar(pagina, query);
    const limite = Number(datos.limite ?? 25);
    const desde = Number(datos.desde ?? 0);
    const episodios = await this.crisis.historial(adulto, validar(uuid, id), { limite, desde });
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'ACCESO_HISTORIAL', resultado: 'PERMITIDO', actor: adulto });
    return { episodios: episodios.map(episodioHttp), limite, desde, aviso };
  }

  @Get('ninos/:id/reporte-basico')
  reporte(@Sesion() adulto: Adulto, @Param('id') id: string) {
    return this.crisis.reporteBasico(adulto, validar(uuid, id));
  }

  @Publico() @Get('videos/:clave')
  video(@Param('clave') clave: string, @Headers('range') range: string | undefined,
    @Res({ passthrough: true }) res: ServerResponse) {
    const data = this.crisis.video(clave);
    res.setHeader('Accept-Ranges', 'bytes');
    if (!range) return new StreamableFile(data, { type: 'video/mp4' });
    const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
    const inicio = parts?.[1] ? Number(parts[1]) : Math.max(data.length - Number(parts?.[2]), 0);
    const fin = parts?.[2] && parts[1] ? Math.min(Number(parts[2]), data.length - 1) : data.length - 1;
    if (!parts || inicio > fin) {
      res.setHeader('Content-Range', 'bytes */' + data.length);
      throw new HttpException('Rango inválido', 416);
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${inicio}-${fin}/${data.length}`);
    return new StreamableFile(data.subarray(inicio, fin + 1), { type: 'video/mp4' });
  }
}
