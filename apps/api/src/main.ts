import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'fs';
import { join } from 'path';
import { AppModule } from './app.module';
import { cleanTmp, FILES_DIR, MAX_UPLOAD_MB } from './common/file-storage';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: '15mb' }); // fotos do ambiente para a IA de imagem

  // Em produção, a API também serve a interface web já compilada (apps/web/dist).
  const web = process.env.WEB_DIST ?? join(__dirname, '../../web/dist');
  if (existsSync(web)) {
    // Arquivos de /assets têm o código no nome (mudou = nome novo): o navegador guarda por 1 ano e não pergunta de novo.
    // O index.html sempre é conferido, para pegar a versão nova logo depois de atualizar.
    app.useStaticAssets(web, {
      setHeaders: (res: any, path: string) => {
        if (/[\\/]assets[\\/]/.test(path)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        else if (path.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    });
    const index = join(web, 'index.html');
    app.use((req: any, res: any, next: any) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) {
        // Arquivo de tela que não existe mais (aba aberta antes da atualização): 404, para a tela recarregar sozinha.
        if (req.path.startsWith('/assets/')) return res.status(404).end();
        res.setHeader('Cache-Control', 'no-cache');
        return res.sendFile(index);
      }
      next();
    });
  }
  const port = Number(process.env.PORT ?? 3000);
  const server = await app.listen(port);
  // Vídeo grande pela internet do celular pode levar muitos minutos: sem limite de tempo por envio.
  server.requestTimeout = 0;
  server.timeout = 0;
  void cleanTmp();
  setInterval(() => void cleanTmp(), 6 * 3600 * 1000).unref();
  console.log(`API em http://localhost:${port}/api`);
  console.log(`Arquivos enviados em ${FILES_DIR} (até ${MAX_UPLOAD_MB} MB cada)`);
}
bootstrap();
