-- Em produção `customers.cpf` ficou NOT NULL sem padrão (diferente do baseline). A reserva pública cria
-- o cliente sem CPF e falhava com ER_NO_DEFAULT_FOR_FIELD. Idempotente: no esquema do repositório já é NULL.
ALTER TABLE customers MODIFY COLUMN cpf VARCHAR(14) NULL DEFAULT NULL;
