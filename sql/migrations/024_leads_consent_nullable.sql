-- consent_at guarda quando a pessoa marcou o consentimento. Era sempre preenchido com NOW(), até sem
-- consentimento informado: a coluna passa a aceitar NULL para registrar só o que foi de fato dado.
ALTER TABLE leads MODIFY COLUMN consent_at DATETIME NULL DEFAULT NULL;
