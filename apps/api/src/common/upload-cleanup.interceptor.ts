import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { discardUploads } from './file-storage';

/**
 * Envio recusado (sem permissão, campo obrigatório faltando...) não deixa arquivo perdido na pasta tmp.
 * Arquivos aceitos já foram movidos para o lugar definitivo, então apagar o temporário não faz nada.
 */
@Injectable()
export class UploadCleanupInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest();
    return next.handle().pipe(
      finalize(() => {
        const files: Express.Multer.File[] = [];
        if (Array.isArray(req?.files)) files.push(...req.files);
        else if (req?.files && typeof req.files === 'object') for (const l of Object.values(req.files)) files.push(...(l as Express.Multer.File[]));
        if (req?.file) files.push(req.file);
        if (files.some((f) => f.path)) void discardUploads(files);
      }),
    );
  }
}
