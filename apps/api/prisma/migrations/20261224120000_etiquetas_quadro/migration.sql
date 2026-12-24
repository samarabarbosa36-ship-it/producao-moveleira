-- Etiquetas do quadro criadas pelo administrador (nome e cor). Os cartões continuam guardando o nome da etiqueta.
CREATE TABLE "BoardLabel" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoardLabel_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BoardLabel_name_key" ON "BoardLabel"("name");
