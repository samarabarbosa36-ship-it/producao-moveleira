-- CRM separado por empresa (Michael 18/12). Tudo o que já existe fica na Paracatu Madeiras, e quem já usava o
-- sistema continua com acesso a ela; o admin dá acesso às outras empresas em Configurações › Empresas.
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "quoteInfo" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Company_name_key" ON "Company"("name");

CREATE TABLE "CompanyAccess" (
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    CONSTRAINT "CompanyAccess_pkey" PRIMARY KEY ("userId","companyId")
);
ALTER TABLE "CompanyAccess" ADD CONSTRAINT "CompanyAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyAccess" ADD CONSTRAINT "CompanyAccess_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "Company" ("id", "name", "updatedAt") VALUES ('00000000-0000-4000-8000-000000000001', 'Paracatu Madeiras', CURRENT_TIMESTAMP);
INSERT INTO "CompanyAccess" ("userId", "companyId") SELECT "id", '00000000-0000-4000-8000-000000000001' FROM "User";

ALTER TABLE "Client" ADD COLUMN "companyId" TEXT;
UPDATE "Client" SET "companyId" = '00000000-0000-4000-8000-000000000001';
ALTER TABLE "Client" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "Client" ADD CONSTRAINT "Client_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Client_companyId_idx" ON "Client"("companyId");

ALTER TABLE "Quote" ADD COLUMN "companyId" TEXT;
UPDATE "Quote" SET "companyId" = '00000000-0000-4000-8000-000000000001';
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
