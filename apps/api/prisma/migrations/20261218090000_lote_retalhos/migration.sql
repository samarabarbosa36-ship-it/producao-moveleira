-- Criar lote como no Dinabox: nome, previsão de entrega, observações e retalhos reservados.
ALTER TABLE "Import" ADD COLUMN "lotMeta" JSONB;
ALTER TABLE "Lot" ADD COLUMN "name" TEXT, ADD COLUMN "dueDate" TIMESTAMP(3), ADD COLUMN "notes" TEXT;
ALTER TABLE "Offcut" ADD COLUMN "reservedLotId" TEXT;
ALTER TABLE "Offcut" ADD CONSTRAINT "Offcut_reservedLotId_fkey" FOREIGN KEY ("reservedLotId") REFERENCES "Lot"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Offcut_reservedLotId_idx" ON "Offcut"("reservedLotId");
