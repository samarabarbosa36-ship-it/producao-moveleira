import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'fs';
import { join } from 'path';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: '5mb' });

  // Em produção, a API também serve a interface web já compilada (apps/web/dist).
  const web = process.env.WEB_DIST ?? join(__dirname, '../../web/dist');
  if (existsSync(web)) {
    app.useStaticAssets(web);
    const index = join(web, 'index.html');
    app.use((req: any, res: any, next: any) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) return res.sendFile(index);
      next();
    });
  }
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`API em http://localhost:${port}/api`);
}
bootstrap();
