import { Controller, Get } from '@nestjs/common';
import { documento } from '../openapi/v1';
import { Publico } from './http';

@Controller()
export class OpenApiController {
  @Publico() @Get('openapi.json')
  especificacion(): object { return documento; }
}
