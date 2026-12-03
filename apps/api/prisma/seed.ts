/**
 * Dados iniciais: o usuário administrador e o modelo de importação do Speedy.
 * Não cria materiais, projetos nem lotes de exemplo: esses dados vêm da operação real.
 *
 * Uso: ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_NAME=... npm run seed
 */
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { SPEEDY_DEFAULT_MAPPING } from '../src/import/fields';

const prisma = new PrismaClient();

async function main() {
  // Usado pelo instalador do Windows para saber se precisa pedir os dados do administrador.
  if (process.argv.includes('--contar-admins')) {
    console.log(await prisma.user.count({ where: { role: 'ADMIN' } }));
    return;
  }
  await prisma.importTemplate.upsert({
    where: { name: 'Speedy Factory (padrão)' },
    update: {},
    create: { name: 'Speedy Factory (padrão)', delimiter: ';', encoding: null, mapping: SPEEDY_DEFAULT_MAPPING, isDefault: true },
  });

  const admins = await prisma.user.count({ where: { role: 'ADMIN' } });
  if (admins === 0) {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password || password.length < 8) {
      throw new Error('Nenhum administrador existe. Defina ADMIN_EMAIL e ADMIN_PASSWORD (8+ caracteres) para criar o primeiro.');
    }
    await prisma.user.create({
      data: { email, name: process.env.ADMIN_NAME ?? 'Administrador', role: 'ADMIN', passwordHash: await bcrypt.hash(password, 10) },
    });
    console.log(`Administrador ${email} criado.`);
  }
}

main()
  .catch((e) => {
    console.error(e.message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
