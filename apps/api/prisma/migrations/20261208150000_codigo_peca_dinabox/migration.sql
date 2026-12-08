-- Código das peças dos lotes criados a partir do Dinabox ("Nome do Ficheiro" no CSV de corte).
-- Começa em 500001 para não se misturar com os códigos que o Speedy gera (242xxx em 12/2026).
CREATE SEQUENCE IF NOT EXISTS "piece_code_seq" START WITH 500001;
