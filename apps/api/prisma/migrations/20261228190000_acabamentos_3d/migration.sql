-- CreateTable
CREATE TABLE "Finish3D" (
    "id" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "photoAt" TIMESTAMP(3),
    "photoMime" TEXT,
    "photo" BYTEA,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Finish3D_pkey" PRIMARY KEY ("id")
);
