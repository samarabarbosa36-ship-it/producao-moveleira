-- Prazos das etapas: quantos dias antes da entrega o projeto precisa sair de cada coluna (vazio = sem prazo).
ALTER TABLE "BoardColumn" ADD COLUMN "daysBefore" INTEGER;
