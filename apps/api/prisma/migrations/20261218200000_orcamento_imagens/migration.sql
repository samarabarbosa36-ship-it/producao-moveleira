-- Imagens dos ambientes do orçamento (vista 3D dos módulos e foto realista feita pela IA).
CREATE TABLE "QuoteImage" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "QuoteImage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "QuoteImage_quoteId_idx" ON "QuoteImage"("quoteId");
ALTER TABLE "QuoteImage" ADD CONSTRAINT "QuoteImage_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
