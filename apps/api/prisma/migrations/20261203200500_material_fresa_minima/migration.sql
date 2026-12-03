-- Materiais cadastrados com refilo/fresa abaixo dos da máquina padrão passam a usar os da máquina
-- (refilo 10 e fresa 6 na ALCA). Com 0 o plano deixava as peças encostadas e o G-code era recusado.
UPDATE "Material" m
SET "kerfMm" = mc."kerfMm"
FROM (SELECT "kerfMm" FROM "Machine" ORDER BY "isDefault" DESC, "createdAt" ASC LIMIT 1) mc
WHERE m."kerfMm" < mc."kerfMm";

UPDATE "Material" m
SET "marginMm" = mc."marginMm"
FROM (SELECT "marginMm" FROM "Machine" ORDER BY "isDefault" DESC, "createdAt" ASC LIMIT 1) mc
WHERE m."marginMm" < mc."marginMm";
