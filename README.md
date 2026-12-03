# Produção Moveleira

Plataforma web de gestão da produção de móveis planejados: importação dos lotes do Speedy Factory,
cadastro de materiais e projetos, e (nas próximas fases) plano de corte, etiquetas, sobras, colmeias e avarias.

Planejamento completo: documento "Plataforma de Produção Moveleira — Análise e Planejamento".

## Fase 2: plano de corte

- Otimizador de corte (MaxRects, várias ordenações) por material, usando a chapa, o refilo (margem), a fresa (kerf)
  e o veio cadastrados no material. Sem veio, gira a peça se ajudar (salvo se o CSV proibir).
- Cada geração cria uma versão; as anteriores ficam no histórico. Aprovação por permissão; o lote só segue para
  liberação com um plano aprovado. Peças sem chapa cadastrada (ex.: retalho) ficam listadas fora do plano.
- Tela com as chapas desenhadas em escala, aproveitamento, retalhos aproveitáveis e impressão.
- Desenho das usinagens das faces A e B (valores do arquivo lidos em cm × 10), com alerta de usinagem fora da peça.
- O plano ainda **não** é enviado à CNC: hoje o Lacut gera o programa da máquina e o formato dele não é conhecido.

## Fase 1

- Banco PostgreSQL com integridade referencial e log de auditoria.
- Login com perfis (Administrador, Projetista, Operador CNC, Almoxarife, Gestor) e permissões individuais.
- Cadastro de materiais (espessura, dimensões de chapa, veio, kerf, margens, custo, estoque, nomes usados no CSV).
- Cadastro de projetos com código único (identificador original).
- Importador de CSV: detecção de delimitador e codificação, mapeamento de colunas, modelos salvos,
  prévia com validação (obrigatórios, dimensões, duplicadas, peças já importadas, materiais não cadastrados,
  espessura divergente, mais de um lote no arquivo, fita sem cor), correção e exclusão de linhas antes de confirmar.
- Lotes com status controlado, histórico e o arquivo CSV original guardado byte a byte.
- Cada peça guarda o ID original do Speedy, a linha original completa do CSV e as usinagens exatamente como vieram.

## Estrutura

```
apps/api   NestJS + Prisma + PostgreSQL (regras de negócio e API em /api)
apps/web   React + Vite (interface; em produção é servida pela própria API)
```

## Rodar localmente

Requisitos: Node 22 e PostgreSQL 16.

```bash
npm install
cp apps/api/.env.example apps/api/.env      # ajuste DATABASE_URL e JWT_SECRET
cd apps/api
npx prisma migrate deploy
ADMIN_EMAIL=voce@empresa.com ADMIN_PASSWORD='senha-forte' ADMIN_NAME='Seu nome' npm run seed
npm run start:dev                            # API em http://localhost:3000/api
# em outro terminal
npm run dev -w apps/web                      # interface em http://localhost:5173
```

## Instalar no servidor Windows da fábrica

Veja [docs/INSTALACAO-WINDOWS.md](docs/INSTALACAO-WINDOWS.md) (Windows Server 2022, sem Docker, com backup diário).

Servidor na nuvem (Ubuntu 24.04, ex.: Hostinger KVM 2): veja [docs/INSTALACAO-NUVEM.md](docs/INSTALACAO-NUVEM.md) (Docker, HTTPS automático e backup diário).

## Rodar com Docker (servidor na nuvem)

```bash
DB_PASSWORD=... JWT_SECRET=... ADMIN_EMAIL=... ADMIN_PASSWORD=... docker compose up -d --build
```

A aplicação fica na porta 3000. O primeiro administrador é criado só se ainda não existir nenhum.
Coloque um proxy com HTTPS (ex.: Caddy ou o do provedor) na frente antes de expor na internet.

## Testes

```bash
cd apps/api && npm test
```

Os testes usam os CSVs reais do Speedy em `apps/api/test/fixtures` (lotes 28, 43, 71 e 76).
O teste de ponta a ponta cria um banco PostgreSQL temporário, roda as migrações e o apaga no fim
(servidor padrão `postgresql://postgres@localhost:5432`, altere com `TEST_PG_SERVER`).

## Pendências de confirmação (antes da Fase 2)

- Unidade das usinagens no CSV (os valores parecem estar em centímetros).
- Significado dos tipos de operação (F1–F4, R1–R2, C1–C2) e das faces A–F.
- Se comprimento/largura do CSV são medida final ou medida de corte.
