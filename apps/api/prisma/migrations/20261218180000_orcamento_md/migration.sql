-- Orçamento no jeito do app da MD: versões, ambientes e formas de pagamento ficam no JSON "doc".
ALTER TABLE "Quote" ADD COLUMN "doc" JSONB;
-- Listas cadastradas (acabamentos, puxadores, acessórios...), cor do cabeçalho e logo de cada empresa.
ALTER TABLE "Company" ADD COLUMN "quoteOptions" JSONB;
