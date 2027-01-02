import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { consultaDocumentos, subirDocumento, uuid } from '../dtos/requests';
import type { Adulto, DocumentoPrivado } from '../entities/domain';
import { AUDITORIA, type AuditoriaPort } from '../ports/output';
import { DocumentosService } from '../services/documentos.service';
import { registrarAuditoriaSeguro, Sesion, validar } from './http';

// Enumerar solo referencias mínimas: nunca exponer objectKey ni URL pública de MinIO.
function referenciaHttp(doc: DocumentoPrivado) {
  return {
    id: doc.id,
    studentId: doc.studentId,
    contentType: doc.contentType,
    sizeBytes: doc.sizeBytes,
    sha256: doc.sha256,
    createdAt: doc.createdAt,
  };
}

// @Controller() sin prefijo base evita barras finales duplicadas al comparar rutas con OpenAPI en validar-contrato.ts.
@Controller()
export class DocumentosController {
  constructor(
    private readonly documentos: DocumentosService,
    @Inject(AUDITORIA) private readonly auditoria: AuditoriaPort,
  ) {}

  @Post('documentos')
  @Header('Cache-Control', 'no-store')
  @HttpCode(201)
  async subir(@Sesion() adulto: Adulto, @Body() body: unknown) {
    const doc = await this.documentos.subir(adulto, validar(subirDocumento, body));
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'ACCESO_DOCUMENTOS', resultado: 'PERMITIDO', actor: adulto });
    return { documento: referenciaHttp(doc) };
  }

  @Get('documentos')
  @Header('Cache-Control', 'no-store')
  async listar(@Sesion() adulto: Adulto, @Query() query: unknown) {
    const { studentId } = validar(consultaDocumentos, query);
    const docs = await this.documentos.listar(adulto, studentId);
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'ACCESO_DOCUMENTOS', resultado: 'PERMITIDO', actor: adulto });
    return { documentos: docs.map(referenciaHttp) };
  }

  @Get('documentos/:id/contenido')
  async descargar(@Sesion() adulto: Adulto, @Param('id') id: string,
    @Res({ passthrough: true }) res: ServerResponse) {
    const doc = await this.documentos.descargar(adulto, validar(uuid, id));
    await registrarAuditoriaSeguro(this.auditoria, { accion: 'ACCESO_DOCUMENTOS', resultado: 'PERMITIDO', actor: adulto });
    res.setHeader('Content-Disposition', `attachment; filename="${doc.filename}"`);
    res.setHeader('Content-Length', String(doc.contenido.length));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(doc.contenido, { type: doc.contentType });
  }
}
