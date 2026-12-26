import { Inject, Injectable } from '@nestjs/common';
import type { Adulto } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import { TRANSACCIONES, type DirectorioRepository, type Transacciones } from '../ports/output';

@Injectable()
export class DirectorioService {
  constructor(@Inject(TRANSACCIONES) private readonly db: Transacciones) {}

  private comoDece<T>(adulto: Adulto, consultar: (repo: DirectorioRepository) => Promise<T>) {
    if (adulto.rol !== 'DECE_INCLUSION') throw new ErrorDominio('permiso');
    return this.db.ejecutar(({ directorio }) => consultar(directorio));
  }

  cursos(adulto: Adulto) {
    return this.comoDece(adulto, repo => repo.cursos());
  }

  docentes(adulto: Adulto) {
    return this.comoDece(adulto, repo => repo.docentes());
  }

  estudiantes(adulto: Adulto, cursoId?: string) {
    return this.comoDece(adulto, async repo => {
      // No distinguir un curso ajeno de uno inexistente. Un curso propio vacío sí es válido.
      if (cursoId && !await repo.cursoVisible(cursoId)) throw new ErrorDominio('permiso');
      return repo.estudiantes(cursoId);
    });
  }

  asignados(adulto: Adulto) {
    if (adulto.rol !== 'DOCENTE') throw new ErrorDominio('permiso');
    return this.db.ejecutar(({ directorio }) => directorio.asignados());
  }
}
