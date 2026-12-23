-- Retalhos: reserva automática, quem usou e histórico de cada um.
ALTER TABLE "Offcut"
  ADD COLUMN "reservedAuto" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "reservedAt" TIMESTAMP(3),
  ADD COLUMN "reservedFor" TEXT,
  ADD COLUMN "usedBy" TEXT,
  ADD COLUMN "usedAt" TIMESTAMP(3),
  ADD COLUMN "takenFromLotId" TEXT;

CREATE TABLE "OffcutEvent" (
  "id" TEXT NOT NULL,
  "offcutId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "person" TEXT,
  "lotCode" TEXT,
  "note" TEXT,
  "userName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OffcutEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OffcutEvent_offcutId_createdAt_idx" ON "OffcutEvent"("offcutId", "createdAt");
ALTER TABLE "OffcutEvent" ADD CONSTRAINT "OffcutEvent_offcutId_fkey" FOREIGN KEY ("offcutId") REFERENCES "Offcut"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "Offcut_takenFromLotId_idx" ON "Offcut"("takenFromLotId");

-- Antes, o retalho escolhido para um lote continuava como "Disponível" na tela.
UPDATE "Offcut" SET "status" = 'RESERVADO', "reservedAt" = "updatedAt" WHERE "reservedLotId" IS NOT NULL AND "status" = 'DISPONIVEL';
-- Reserva feita à mão guardava o "para quem" no mesmo campo do uso.
UPDATE "Offcut" SET "reservedFor" = "usedNote", "usedNote" = NULL, "reservedAt" = "updatedAt" WHERE "status" = 'RESERVADO' AND "reservedLotId" IS NULL;
