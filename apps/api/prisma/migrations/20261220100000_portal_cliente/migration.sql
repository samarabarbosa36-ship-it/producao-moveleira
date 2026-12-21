-- AlterTable
ALTER TABLE "BoardCard" ADD COLUMN     "portalAt" TIMESTAMP(3),
ADD COLUMN     "portalOpts" JSONB,
ADD COLUMN     "portalSeenAt" TIMESTAMP(3),
ADD COLUMN     "portalToken" TEXT;

-- CreateTable
CREATE TABLE "PortalDocument" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "needsSignature" BOOLEAN NOT NULL DEFAULT true,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storagePath" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "quoteId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "viewedAt" TIMESTAMP(3),
    "signedAt" TIMESTAMP(3),
    "signerName" TEXT,
    "signerDoc" TEXT,
    "signature" BYTEA,
    "signerIp" TEXT,
    "signerAgent" TEXT,
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "PortalDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BoardCard_portalToken_key" ON "BoardCard"("portalToken");

-- CreateIndex
CREATE INDEX "PortalDocument_cardId_idx" ON "PortalDocument"("cardId");

-- AddForeignKey
ALTER TABLE "PortalDocument" ADD CONSTRAINT "PortalDocument_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "BoardCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;
