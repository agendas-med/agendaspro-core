-- Preferência de tema do painel (light, dark ou system). NULL = nunca escolheu; o painel trata como claro.
-- Idempotente: ADD COLUMN IF NOT EXISTS.
ALTER TABLE users ADD COLUMN IF NOT EXISTS theme VARCHAR(10) NULL DEFAULT NULL;
