import { Controller, Get, Query } from '@nestjs/common';
import { consultaEstudiantes, sinParametros } from '../dtos/requests';
import type { Adulto } from '../entities/domain';
import { DirectorioService } from '../services/directorio.service';
import { Sesion, validar } from './http';

@Controller()
export class DirectorioController {
  constructor(private readonly directorio: DirectorioService) {}

  @Get('cursos')
  async cursos(@Sesion() adulto: Adulto, @Query() query: unknown) {
    validar(sinParametros, query);
    return { cursos: await this.directorio.cursos(adulto) };
  }

  @Get('docentes')
  async docentes(@Sesion() adulto: Adulto, @Query() query: unknown) {
    validar(sinParametros, query);
    return { docentes: await this.directorio.docentes(adulto) };
  }

  @Get('estudiantes')
  async estudiantes(@Sesion() adulto: Adulto, @Query() query: unknown) {
    const { cursoId } = validar(consultaEstudiantes, query);
    return { estudiantes: await this.directorio.estudiantes(adulto, cursoId) };
  }

  @Get('docentes/me/estudiantes')
  async asignados(@Sesion() adulto: Adulto, @Query() query: unknown) {
    validar(sinParametros, query);
    return { estudiantes: await this.directorio.asignados(adulto) };
  }
}
