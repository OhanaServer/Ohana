import { Controller, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { consultaVoz, uuid } from '../dtos/requests';
import type { Adulto } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import { VozService } from '../services/voz.service';
import { Sesion, validar } from './http';

@Controller('ninos/:id')
export class VozController {
  constructor(private readonly voz: VozService) {}

  @Post('voz') @HttpCode(200)
  async procesar(@Sesion() adulto: Adulto, @Param('id') id: string, @Query() query: unknown,
    @Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse) {
    const { modo } = validar(consultaVoz, query);
    if (req.headers['content-type'] !== 'audio/pcm' || req.headers['content-encoding']) {
      throw new ErrorDominio('datos');
    }
    const control = new AbortController();
    const cancelar = () => control.abort();
    req.once('aborted', cancelar);
    res.once('close', cancelar);
    if (req.destroyed || res.destroyed) cancelar();
    try {
      return await this.voz.procesar(adulto, validar(uuid, id), req, control.signal, modo);
    } finally {
      req.off('aborted', cancelar);
      res.off('close', cancelar);
    }
  }
}
