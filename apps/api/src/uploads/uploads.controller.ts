import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common';
import { createWriteStream, promises as fsp } from 'fs';
import { AuthUser, CurrentUser } from '../common/decorators';
import { chunkPath, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB, readChunkMeta, startChunked } from '../common/file-storage';

/** Cada pedaço: no máximo 64 MB (a Cloudflare aceita até 100 MB por requisição). */
const MAX_PART = 64 * 1024 * 1024;

/**
 * Envio de arquivo grande em pedaços (para funcionar pela internet, atrás da Cloudflare).
 * 1) POST /uploads {name, mime, size} -> {id}
 * 2) PUT /uploads/:id?offset=N com os bytes do pedaço (pode repetir o mesmo pedaço se a internet cair)
 * 3) o formulário normal manda o "bilhete" {id} no lugar do arquivo (ver CHUNK_MARK).
 */
@Controller('uploads')
export class UploadsController {
  @Post()
  @HttpCode(200)
  async start(@Body() body: any, @CurrentUser() me: AuthUser) {
    const size = Number(body?.size);
    if (!Number.isInteger(size) || size <= 0) throw new BadRequestException('Tamanho do arquivo inválido.');
    if (size > MAX_UPLOAD_BYTES) throw new BadRequestException(`Arquivo grande demais. O limite é ${MAX_UPLOAD_MB} MB por arquivo.`);
    const name = String(body?.name ?? 'arquivo').replace(/[\r\n"\\/]/g, '_').slice(0, 200) || 'arquivo';
    const mime = String(body?.mime ?? '').slice(0, 120);
    return { id: await startChunked({ userId: me.id, name, mime, size }) };
  }

  @Put(':id')
  async part(@Param('id') id: string, @Query('offset') off: string, @Req() req: any, @CurrentUser() me: AuthUser) {
    const meta = await readChunkMeta(id);
    if (!meta) throw new BadRequestException('Envio não encontrado. Mande o arquivo de novo.');
    if (meta.userId !== me.id) throw new ForbiddenException('Este envio é de outro usuário.');
    const offset = Number(off);
    const path = chunkPath(id);
    const cur = (await fsp.stat(path)).size;
    // Só aceita continuar de onde parou (ou repetir um pedaço já recebido).
    if (!Number.isInteger(offset) || offset < 0 || offset > cur || offset >= meta.size) throw new BadRequestException('Pedaço fora de ordem.');
    const written = await new Promise<number>((ok, fail) => {
      let n = 0;
      const out = createWriteStream(path, { flags: 'r+', start: offset });
      req.on('data', (d: Buffer) => {
        n += d.length;
        if (n > MAX_PART || offset + n > meta.size) {
          req.unpipe(out);
          out.destroy();
          req.destroy();
          fail(new BadRequestException('Pedaço grande demais.'));
        }
      });
      req.on('error', fail);
      out.on('error', fail);
      out.on('finish', () => ok(n));
      req.pipe(out);
    });
    if (offset + written < cur) await fsp.truncate(path, cur);
    else await fsp.truncate(path, offset + written);
    return { received: Math.max(cur, offset + written), size: meta.size };
  }
}
