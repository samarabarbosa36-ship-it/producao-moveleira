-- Várias máquinas: tipo de cada uma (Nesting CNC, seccionadora, guilhotina, coladeira, furadeira, outra).
ALTER TABLE "Machine" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'NESTING_CNC';
