-- AlterTable
ALTER TABLE "BoardCard" ADD COLUMN     "paidValue" DECIMAL(14,2),
ADD COLUMN     "soldAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "BoardColumn" ADD COLUMN     "lost" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sale" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "BoardCard_soldAt_idx" ON "BoardCard"("soldAt");


-- Coluna onde a venda fecha e coluna de perdidos, pelo nome das colunas que vieram do Trello (dá para mudar em Colunas e equipe).
UPDATE "BoardColumn" SET sale = true
  WHERE id = (SELECT id FROM "BoardColumn" WHERE archived = false AND name ILIKE 'negociado%' ORDER BY position LIMIT 1);
UPDATE "BoardColumn" SET lost = true WHERE archived = false AND (name ILIKE 'declinad%' OR name ILIKE 'perdid%');

-- Valor do contrato escrito no título do cartão do Trello ("... R$ 58.000,00 ...").
UPDATE "BoardCard" SET "saleValue" = replace(replace(v[1], '.', ''), ',', '.')::numeric
FROM (SELECT id AS cid, regexp_match(title, 'R\$\s*([0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]{2})?|[0-9]+(?:,[0-9]{2})?)(?![0-9,.])') AS v FROM "BoardCard") x
WHERE x.cid = "BoardCard".id AND "saleValue" IS NULL AND x.v IS NOT NULL;

-- Data da venda: a data da compra/pedido escrita no título; senão, quando o cartão foi criado no Trello.
-- Só para cartões que já passaram da coluna de venda (ou estão nos concluídos).
WITH s AS (SELECT min(position) AS pos FROM "BoardColumn" WHERE archived = false AND sale = true),
sold AS (
  SELECT c.id, c.title, c."trelloId", c."createdAt"
  FROM "BoardCard" c JOIN "BoardColumn" k ON k.id = c."columnId", s
  WHERE c."soldAt" IS NULL AND NOT k.lost AND (k.done OR (s.pos IS NOT NULL AND k.position >= s.pos))
),
d AS (
  SELECT id, regexp_match(title, '(?:compra|pedido|venda)(.{0,80}?)([0-9]{1,2})/([0-9]{1,2})/(20[0-9]{2})', 'i') AS m, "trelloId", "createdAt" FROM sold
)
UPDATE "BoardCard" c SET "soldAt" = CASE
    WHEN d.m IS NOT NULL AND d.m[1] !~* '(entrega|prazo|previs)' AND d.m[3]::int BETWEEN 1 AND 12 AND d.m[2]::int BETWEEN 1 AND 31
      THEN make_date(d.m[4]::int, d.m[3]::int, LEAST(d.m[2]::int, 28))::timestamp + (d.m[2]::int - LEAST(d.m[2]::int, 28)) * interval '1 day'
    WHEN d."trelloId" ~ '^[0-9a-f]{24}$' THEN to_timestamp(('x' || substr(d."trelloId", 1, 8))::bit(32)::bigint)::timestamp
    ELSE d."createdAt"
  END
FROM d WHERE d.id = c.id;
