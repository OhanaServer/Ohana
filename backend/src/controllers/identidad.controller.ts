import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { login, registro } from '../dtos/requests';
import { IdentidadService } from '../services/identidad.service';
import { Publico, validar } from './http';

@Controller('auth')
export class IdentidadController {
  constructor(private readonly identidad: IdentidadService) {}

  @Publico() @Post('registro')
  registrar(@Body() body: unknown) {
    return this.identidad.registrar(validar(registro, body));
  }

  @Publico() @Post('login') @HttpCode(200)
  iniciar(@Body() body: unknown) {
    return this.identidad.iniciar(validar(login, body));
  }

  @Post('logout') @HttpCode(204)
  cerrar(@Req() req: { token: string }) {
    return this.identidad.cerrar(req.token);
  }
}
