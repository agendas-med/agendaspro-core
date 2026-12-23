-- Preço e custo do serviço congelados no agendamento. Antes, vendas e relatórios liam services.value:
-- mudar o preço de um serviço alterava o total de vendas antigas (inclusive das já pagas).
-- NULL é permitido porque a versão anterior da API ainda insere sem estas colunas durante o deploy;
-- quem lê usa COALESCE(aps.unit_price, s.value). Idempotente: só preenche o que está vazio.
ALTER TABLE appointment_services ADD COLUMN IF NOT EXISTS unit_price DECIMAL(12,2) NULL DEFAULT NULL;
ALTER TABLE appointment_services ADD COLUMN IF NOT EXISTS unit_cost DECIMAL(12,2) NULL DEFAULT NULL;
UPDATE appointment_services aps JOIN services s ON s.id = aps.service_id
   SET aps.unit_price = COALESCE(aps.unit_price, s.value), aps.unit_cost = COALESCE(aps.unit_cost, s.cost)
 WHERE aps.unit_price IS NULL OR aps.unit_cost IS NULL;
