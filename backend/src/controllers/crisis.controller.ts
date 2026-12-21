import { Body, Controller, Get, Headers, HttpException, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { pagina, seleccion, uuid, valoracion } from '../dtos/requests';
import type { Adulto } from '../entities/domain';
import { CrisisService } from '../services/crisis.service';
import { Publico, Sesion, validar } from './http';

@Controller()
export class CrisisController {
  constructor(private readonly crisis: CrisisService) {}

  @Publico() @Get('catalogo')
  ayuda() { return this.crisis.ayuda(); }

  @Get('ninos/:id/catalogo')
  catalogo(@Sesion() adulto: Adulto, @Param('id') id: string) {
    return this.crisis.catalogo(adulto, validar(uuid, id));
  }

  @Post('crisis')
  registrar(@Sesion() adulto: Adulto, @Body() body: unknown, @Headers('idempotency-key') clave?: string) {
    return this.crisis.registrar(adulto, validar(seleccion, body), validar(uuid.optional(), clave));
  }

  @Put('ninos/:id/crisis/:episodioId/valoracion')
  valorar(@Sesion() adulto: Adulto, @Param('id') id: string, @Param('episodioId') episodio: string,
    @Body() body: unknown) {
    return this.crisis.valorar(adulto, validar(uuid, id), validar(uuid, episodio), validar(valoracion, body).efectividad);
  }

  @Get('ninos/:id/historial')
  historial(@Sesion() adulto: Adulto, @Param('id') id: string, @Query() query: unknown) {
    return this.crisis.historial(adulto, validar(uuid, id), validar(pagina, query));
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
