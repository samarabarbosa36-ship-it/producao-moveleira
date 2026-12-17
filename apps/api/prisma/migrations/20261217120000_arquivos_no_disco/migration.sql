-- Arquivos novos ficam na pasta do servidor (vídeos grandes); os antigos continuam no banco.
ALTER TABLE "TicketAttachment" ALTER COLUMN "content" DROP NOT NULL, ADD COLUMN "storagePath" TEXT;
ALTER TABLE "ServiceFile" ALTER COLUMN "content" DROP NOT NULL, ADD COLUMN "storagePath" TEXT;
ALTER TABLE "ScheduleFile" ALTER COLUMN "content" DROP NOT NULL, ADD COLUMN "storagePath" TEXT;
ALTER TABLE "BoardAttachment" ADD COLUMN "storagePath" TEXT;
