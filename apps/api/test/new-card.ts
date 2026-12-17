import { PrismaClient } from '@prisma/client';
import request from 'supertest';

/**
 * Cria um cartão como a tela faz: com todos os obrigatórios (cliente, ambiente, vendedor, entrega,
 * prioridade, projetista e um anexo). O que o teste não passar ganha um valor de teste.
 */
export function newCard(server: any, auth: Record<string, string>, prisma: PrismaClient, body: Record<string, unknown>, file?: { buf: Buffer; name: string; type: string }) {
  return { expect: async (status: number) => (await send(server, auth, prisma, body, file)).req.expect(status) };
}

async function send(server: any, auth: Record<string, string>, prisma: PrismaClient, body: Record<string, unknown>, file?: { buf: Buffer; name: string; type: string }) {
  const member = async (name: string, fn: string) =>
    (await prisma.teamMember.upsert({ where: { name }, update: {}, create: { name, functions: [fn] } })).id;
  const dados = {
    clientName: body.clientName ?? body.title,
    environments: ['Cozinha'],
    dueDate: '2027-01-29',
    priority: 'NORMAL',
    ...body,
    sellerId: body.sellerId ?? (await member('Vendedor Teste', 'VENDEDOR')),
    designerId: body.designerId ?? (await member('Projetista Teste', 'PROJETISTA')),
  };
  const f = file ?? { buf: Buffer.from('%PDF-1.4'), name: 'documento de venda.pdf', type: 'application/pdf' };
  // Embrulhado: o supertest é "thenable" e o await o executaria antes do expect.
  return { req: request(server).post('/api/board/cards').set(auth).field('dados', JSON.stringify(dados)).attach('files', f.buf, { filename: f.name, contentType: f.type }) };
}
