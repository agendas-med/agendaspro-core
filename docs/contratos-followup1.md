# Contratos: Core follow-up 1

Ajustes do core após F1–F5. Todos são **compatíveis** com os contratos anteriores, salvo quando a seção diz "mudança de comportamento". As mudanças pontuais de F4, F5-A e F5-B também estão anotadas nos respectivos `contratos-*.md`; este arquivo reúne os itens novos.

## D1. Foto do profissional (upload no core)

O dyno do Heroku tem disco efêmero, e o fallback local de `config/s3.js` (`static/uploads`) perde arquivos a cada deploy. Por isso a foto do profissional fica no banco (`professional_photos`, migração 015), sem depender de S3.

| Método | Rota | Papel | Corpo / resposta |
| --- | --- | --- | --- |
| `POST` | `/professionals/:id/photo` | admin | `{ "image": "data:image/png;base64,..." }` → `200 {data: <profissional>}` com `photo_url` preenchida |
| `DELETE` | `/professionals/:id/photo` | admin | `200 {data: <profissional>}`; `photo_url` vira `null` se apontava para a foto do core |
| `GET` | `/files/professional-photo/:id/:hash` | pública | bytes da imagem |

Regras:

- **Formatos aceitos:** só PNG, JPEG e WebP, enviados como data URL base64.
- **Validação pelos bytes:** o tipo é conferido pelos primeiros bytes (magic number) e tem de bater com o tipo declarado. SVG, GIF, HTML disfarçado ou URL dão `400`.
- **Limite de tamanho:** `PROFESSIONAL_PHOTO_MAX_BYTES` (padrão 1 MiB decodificado). Acima disso a resposta é `413`. O corpo JSON dessa rota aceita até 2 MB, então valores acima de ~1,4 MiB não têm efeito.
- **URL:** `photo_url` = `<PUBLIC_API_URL>/files/professional-photo/<id>/<16 hex do sha256>`.
  - A URL muda a cada troca de imagem; a antiga passa a responder `404`.
  - Cache: `public, max-age=31536000, immutable`.
  - Cabeçalhos de segurança: `X-Content-Type-Options: nosniff` e `Content-Security-Policy: default-src 'none'; sandbox`.
- **Pública por design:** a foto já aparece na página pública. Sem o hash da versão atual, a rota dá `404`.
- **Isolamento:**
  - profissional de outra empresa: `404`;
  - membro não admin: `401` (mesmo comportamento das demais rotas admin de `/professionals`).
- **`photo_url` externa:** o `PATCH /professionals/:id` com `photo_url` continua aceito. `DELETE .../photo` não apaga uma URL externa.
- **Exclusão:** a foto some junto com o profissional ou a empresa (`ON DELETE CASCADE`).

## D2. Vínculo profissional ↔ usuário (`professionals.user_id`)

O campo `user_id` já era aceito em `POST`/`PATCH /professionals`. O que mudou:

| Método | Rota | Papel | Resposta |
| --- | --- | --- | --- |
| `GET` | `/professionals/members` | admin | `{data: [{user_id, name, email, professional_id}]}`: membros da empresa e o profissional **ativo** vinculado (ou `null`), para o seletor do painel |
| `GET` | `/professionals/me` | membro | `{data: <profissional> \| null}`: o profissional ativo do usuário logado nesta empresa |

Regras do vínculo:

- **Um vínculo por usuário:** cada usuário fica ligado a no máximo **um profissional ativo** por empresa. Se ele já estiver ligado a outro, a resposta é `409 {error: {code: "professional_user_taken", message, professional_id}}`, onde `professional_id` é o profissional que já tem o vínculo.
  - Isso vale para criar, para `PATCH` com `user_id` e para reativar (`active: true`).
  - A checagem roda com a empresa travada (`FOR UPDATE`), então duas requisições simultâneas não criam vínculo duplicado.
- **Desativar libera o usuário:** um profissional desativado não segura o vínculo.
- **Usuário de outra empresa:** `400`, como antes.
- **Saída da empresa:** quando o usuário é removido (`DELETE /companies/remove_user/:id`), o `user_id` dos profissionais dele vira `null`. O profissional continua existindo.

## D3. Quota `max_team_users` atômica

O uso da quota é a soma de **membros** e **convites pendentes não vencidos**. Free tem limite 2; Premium é ilimitado.

- **Convite (`POST /companies/invite_user`):**
  - A empresa é travada (`SELECT … FOR UPDATE`) e a contagem e o `INSERT` do convite rodam na mesma transação. Convites simultâneos não passam do limite.
  - Acima do limite, a resposta é `402 {error: {code: "plan_upgrade_required", quota: "max_team_users", limit, used, plan}}`, igual a antes.
  - O e-mail sai depois do commit.
- **Aceite (`POST /companies/enter_company`):** o convite pendente já está contado, então aceitar não aumenta o uso. O aceite só é recusado com o mesmo `402` se a equipe já estiver **acima** do limite, por exemplo depois de um downgrade. Nesse caso o convite continua pendente.
  - Mudança de comportamento: antes, o aceite entrava sem checar a quota.
  - Os demais erros do aceite continuam `400`.

## D4. Agendamento do bot sempre com profissional

- Booking público (`/public/.../appointments`) e o bot F4 já escolhiam um profissional apto e livre. Isso não mudou.
- O **bot legado do WhatsApp** (removido em dezembro de 2026) criava agendamentos com `professional_id = NULL`. Agora usa `autoAssign`:
  - Candidatos: profissionais **ativos** que atendem **todos** os serviços do agendamento, em ordem de id.
  - Fica com o primeiro sem conflito no horário.
  - Se todos estão ocupados, a criação falha com o erro de horário ocupado (`slot_taken`, "Nenhum profissional disponível neste horário.").
  - Se nenhum profissional atende os serviços, o agendamento continua sem profissional, como antes. Assim, empresas sem cadastro de profissionais não quebram.
- O painel (`POST /appointments`) e as ferramentas do assistente (F5-B) **não mudaram**: sem `professional_id`, continuam sem profissional.
## D5. Dinheiro em `DECIMAL(12,2)` (migração 016)

- Migração `016_money_decimal.sql` (idempotente) muda de `FLOAT` para `DECIMAL(12,2) NOT NULL` as colunas:
  - `accounts_receivable.amount`
  - `payments.amount`
  - `products.value` e `products.cost`
  - `services.value` e `services.cost`

  Estoque e quantidades (`products.current_stock`, `stock_movements.quantity`) continuam `FLOAT`.
- Valores gravados com mais de 2 casas são arredondados para 2 casas.
- O pool (`mysql.js`) converte `DECIMAL` em `Number`, então os campos da API continuam numéricos.
- `SUM` e `AVG` sobre essas colunas também voltam como número, não string.
- **Mudança visível:** `sales_products.unit_price` já era `DECIMAL` e chegava como **string** (`"10.50"`). Agora chega como **número** (`10.5`) em todas as respostas que o expõem, por exemplo o `value` dos itens de venda.
## D6. `Retry-After` legível pelo front

- `/public/*` já expunha `Access-Control-Expose-Headers: Retry-After` (F3/F5-A).
- Agora o CORS global da API autenticada também expõe esse header. Assim, o front, que roda em outra origem, consegue ler o `Retry-After` dos 429 de:
  - login, cadastro, reset e convite;
  - assistente.
- No assistente, o corpo continua trazendo `error.retry_after`. Nada foi removido.

## D7. `sql/structure.sql` regenerado

- `sql/structure.sql` foi regenerado de um banco vazio com as migrations 001–018 aplicadas (regenerado de novo após as migrations 017/018 do adendo), pelo `mariadb-dump --no-data`. O snapshot:
  - não tem `AUTO_INCREMENT=N`, `DEFINER` nem dados;
  - não inclui `schema_migrations`;
  - termina com a view canônica (`sql/appointment-status-view.sql`).
- Verificação: carregar o snapshot num banco vazio e rodar `npm run db:migrate` em seguida dá exatamente o mesmo schema do banco migrado do zero (`diff` vazio).
- A fonte da verdade continuam sendo as migrations. O snapshot serve de referência e para `sql/inserts.sql`.
- Ao criar uma migration nova, regenere o snapshot do mesmo jeito.

# Adendo: assistente (compatível com F5-B)

Tudo o que já existia no `contratos-f5b.md` continua valendo. Os itens abaixo são **adições**; mudanças de status ou de formato estão marcadas.

## A1. `GET /assistant/status` (membro)

- Somente leitura: não consome nem cria o contador de cota.
- Fica **antes** do gate do `ASSISTANT_ENABLED`. Com o assistente desligado, responde `200` com `enabled:false`; as demais rotas continuam `503 assistant_disabled`.

```
{ data: {
  enabled, plan: {code, name}, role: 'admin'|'member',
  usage: {interactions_used, interactions_limit (null = ilimitado), period: 'YYYY-MM'},
  ai_available,
  rag_enabled,
  actions: {enabled, reason: null|'assistant_disabled'|'not_configured'|'plan', tools: [ferramentas de escrita que ESTE usuário pode propor]},
  read_tools: [...],
  knowledge_admin
} }
```

- `ai_available` diz se há provider de IA. Sem ele, só o roteador determinístico responde.
- `actions.enabled` só é `true` com o assistente ligado, `ASSISTANT_TOKEN_SECRET` configurado e plano com `assistant_actions`.
- O front pode trocar o teste `GET /assistant/conversations` por esta rota, e o `/billing/subscription` pelo `usage` daqui.
## A2. `degraded` e `source` na resposta da mensagem

`POST /assistant/conversations/:id/messages` ganha dois campos aditivos em `data` (nada removido):

- `source`: `template` (resposta determinística/montada pelo core), `ai` (texto gerado pelo provedor) ou `fallback` (provedor falhou ao rotear; resposta genérica de indisponibilidade).
- `degraded`: `true` quando `source = fallback` **ou** quando a ferramenta rodou mas a redação pela IA falhou e o core respondeu com o template cru. `false` nos demais casos.

Interação `fallback` continua não contando cota (`usage.counted = false`); template após falha de redação conta (`counted = true`), pois a ferramenta foi executada. A UI pode exibir um aviso discreto quando `degraded = true`.

## A3. Base de conhecimento: `active` e PATCH parcial

Migration `017_assistant_knowledge_active.sql`: coluna `assistant_knowledge.active TINYINT(1) NOT NULL DEFAULT 1` (itens existentes ficam ativos).

- Todos os itens retornados (`GET`, `POST`, `PUT`, `PATCH`) ganham `active: boolean`.
- `POST /assistant/knowledge` aceita `active` opcional (padrão `true`).
- `PUT /assistant/knowledge/:id` continua exigindo `kind`, `title`, `content` (igual ao F5-B); `active` é opcional e, ausente, **mantém** o valor atual.
- **Novo** `PATCH /assistant/knowledge/:id` (admin): corpo parcial com qualquer subconjunto de `kind`, `title`, `content`, `active` (ao menos um campo; senão 400 `{errors:[...]}`). Resposta 200 com o item completo.
- Inativo sai do RAG imediatamente (embeddings do item removidos) e não é reindexado pelo reconcile; `search_knowledge` não o cita. Reativar agenda a reindexação (job `assistant_rag_reconcile`, até 1 por hora por empresa).
- Itens inativos contam para o limite de 500 itens.

## A4. Reemissão segura do `confirm_token`

Problema: `GET /assistant/conversations/:id` lista `pending_actions` **sem** token (F5-B, mantido); se a UI perdeu o token (recarregou a página), a ação não podia ser confirmada.

**Novo** `POST /assistant/actions/:id/token` (membro; sem corpo):

- Só para ação do **mesmo usuário e empresa** (senão 404 `action_not_found`, indistinguível de inexistente).
- 200 `{ data: { action_id, tool, summary, risk, params_preview: null, expires_at, confirm_token } }` — mesmo formato da proposta; `params_preview` não é persistido e volta `null` (use `summary`).
- **Nunca devolve o token antigo**: a migration `018_assistant_action_token_version.sql` adiciona `assistant_actions.token_version`; cada reemissão incrementa a versão de forma atômica (CAS) e o token anterior passa a responder 403 `invalid_confirm_token`. Só o token mais recente vale.
- **Não estende** a expiração (`expires_at` igual ao da proposta).
- Erros: 410 `action_expired`, 409 `action_already_processed` (`details.status`), 503 `assistant_actions_disabled` (sem `ASSISTANT_TOKEN_SECRET`), 404 `action_not_found`.
- Auditoria: evento `action_token_reissued` (sem o token).
- Compatibilidade: tokens de versão 0 (todas as propostas, como no F5-B) têm exatamente o mesmo HMAC de antes; a versão só entra no HMAC quando > 0. Confirm segue `POST /assistant/actions/:id/confirm { confirm_token }`.

## A5. Erros com código (base de conhecimento, RBAC, 404 por recurso)

Todas as respostas abaixo saem no formato `{ error: { code, message, ... } }`:

| Rota | Antes (F5-B) | Agora |
|---|---|---|
| `/assistant/knowledge*` por não admin | 401 `{message}` | **403** `admin_required` |
| `PUT/PATCH/DELETE /assistant/knowledge/:id` inexistente ou de outra empresa | 404 `{message}` | 404 `knowledge_not_found` |
| `/assistant/knowledge/:id` com id não numérico | 400 `{message:'Id inválido.'}` | 404 `knowledge_not_found` |
| corpo inválido em `POST/PUT/PATCH /assistant/knowledge*` | 400 `{errors:[{message,field}]}` | 400 `{ error: { code: 'validation_error', message, fields: [{message,field}] }, errors: [...] }` (o `errors[]` antigo continua) |
| `POST /assistant/knowledge` com 500 itens | 400 `{message}` | **409** `knowledge_limit_reached` (`error.limit = 500`) |
| `/assistant/conversations/:id*` com id malformado | 404 `not_found` | 404 `conversation_not_found` |
| `/assistant/actions/:id/*` com id malformado | 404 `not_found` | 404 `action_not_found` |

- A UI que classifica só por status (como `classifyKnowledgeError`) segue funcionando: 403 cai em "forbidden", 404 em "not_found", 400 em "validation", 409 em "limit", e agora há `error.message` para exibir.
- Os campos de texto da KB passam a ser gravados já com `trim`.
- O `requireAdmin` compartilhado (401) não mudou nas outras rotas do core; só a base de conhecimento usa a guarda nova.

## A6. `created_at` / `updated_at`: já são UTC correto (sem mudança de código)

Investigado e reproduzido: a conexão roda `SET time_zone = '-03:00'` e o pool lê DATETIME como `-03:00`, então o core serializa o **instante correto** em ISO-8601 UTC (`...Z`). Um registro criado às 14:00 de Brasília sai como `17:00:00.000Z` — isso é "hora local + 3h com Z" e é o valor certo, não um bug.

- A UI deve converter para exibição: `new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })` (ou o fuso da empresa). Nunca exiba a string ISO crua nem remova o `Z`.
- Teste de regressão (`followup1-assistant`, subteste 6): `created_at`/`updated_at` de conversa, mensagens, listagem e base de conhecimento ficam a menos de 2 min de `Date.now()`.

## A7. Proposta negada não consome cota

Quando a mensagem termina em erro de proposta — 402 `plan_upgrade_required` (plano sem `assistant_actions`), 403 `assistant_forbidden` (membro em ferramenta de admin), 503 `assistant_actions_disabled` (sem `ASSISTANT_TOKEN_SECRET`) ou 400 `assistant_tool_error` — o core:

- devolve a interação da cota (`usage_counters` volta ao valor anterior; já era assim no F5-B, agora coberto por teste para 402/403/503);
- **novo:** apaga a pergunta do usuário gravada para essa tentativa, então `message_count` e `GET /assistant/conversations/:id` ficam como antes (sem pergunta órfã sem resposta);
- registra `message_denied` na auditoria (inalterado).

Proposta criada com sucesso continua contando 1 interação. O corpo de erro é o mesmo do F5-B.

## A8. Excluir conversa e `id` nas mensagens

**Novo** `DELETE /assistant/conversations/:id` (membro; só a própria conversa):

- 200 `{ data: { id, deleted: true } }`. Exclusão definitiva: as mensagens são apagadas (FK `ON DELETE CASCADE`).
- Ações `pending` daquela conversa passam a `expired` na mesma transação; confirmar depois responde 410 `action_expired`.
- A auditoria (`conversation_deleted`, só contagem, sem texto) e o histórico de ações já executadas permanecem.
- Conversa de outro usuário/empresa, inexistente, já excluída ou id malformado: 404 `conversation_not_found`.
- A exclusão não devolve cota.

Mensagens ganham `id` (inteiro, crescente na conversa) em `GET /assistant/conversations/:id` (`messages[].id`). A resposta de `POST .../messages` ganha `user_message_id` e `message_id` (pergunta e resposta gravadas, os mesmos ids do GET). Em erro (A7) nada é gravado e esses campos não existem. Tudo aditivo.

## A9. `Retry-After` exposto via CORS

Já entregue no D6: o CORS global expõe `Retry-After` (`exposedHeaders`), então a UI no navegador consegue ler o header nos 429. O corpo continua trazendo `error.retry_after` (segundos) nos 429 do assistente, como no F5-B; use o corpo como fonte principal e o header como alternativa. Nenhuma mudança adicional.

## Verificação

- Suíte completa em série (`node --test --test-concurrency=1`) contra MariaDB 11.4 descartável: 207/207. Testes do adendo do assistente em `test/followup1-assistant.integration.test.js` (9 subtestes).
