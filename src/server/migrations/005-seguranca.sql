-- Segurança antes da venda no thelinkpays (24/12/2026, revisada em 25/12).
-- Aplicar ANTES do merge (cada merge na main publica o Worker):
--   npx wrangler d1 execute db-petshop --remote --file=src/server/migrations/005-seguranca.sql
-- O schema.sql é a fonte da verdade nos testes e já cria tudo em banco novo.
--
-- Rodar UMA vez. As três primeiras instruções e a última podem repetir sem
-- efeito; os ALTER TABLE falham com "duplicate column name" se já rodaram. Se a
-- primeira execução parar no meio, rode as que faltam uma a uma com
--   npx wrangler d1 execute db-petshop --remote --command="<instrução>"
--
-- O que muda:
--  - Pet shop antigo sem linha em `tenants` (criado pelo setup de PIN antigo
--    ou pelo modo piloto) ganha a linha. Sem ela, o endereço dele parecia
--    livre: um cadastro novo com o mesmo nome recebia o token dele, e uma
--    troca de endereço apagava o acesso e juntava os dados. O código agora
--    também confere todas as tabelas, mas a linha fecha o buraco no dado e
--    deixa a agenda pública do pet shop antigo funcionando (loja sem linha
--    em `tenants` responde 404 nas rotas públicas). O piloto `default` fica
--    de fora: ele sempre existe e não troca de endereço.
--  - Tabela de tentativas para o limite de login, cadastro e rotas públicas.
--  - Pix por pet shop (antes vinha de FACIN_PIX_* do Worker, igual para
--    todos). O tenant piloto `default` continua com o Pix do Worker até
--    cadastrar o próprio; os outros pet shops cadastram o deles em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes do plano pago), e o
--    endereço antigo fica reservado para sempre (`slugs_antigos`).
--  - Um pet por horário e profissional (índice único). ANTES de aplicar,
--    procure horários repetidos (a instrução falha se houver):
--      SELECT tenant_id, profissional_id, scheduled_date, start_time, COUNT(*) AS n
--      FROM agendamentos WHERE status IN ('agendado', 'confirmado', 'concluido')
--      GROUP BY 1, 2, 3, 4 HAVING n > 1;
--    Resolva cada um no painel (remarcar ou cancelar) e rode a instrução.
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT tenant_id, '', '' FROM (SELECT tenant_id FROM owner_auth UNION SELECT tenant_id FROM tenant_contas UNION SELECT tenant_id FROM configuracoes UNION SELECT tenant_id FROM profissionais UNION SELECT tenant_id FROM tutores UNION SELECT tenant_id FROM agendamentos) WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS slugs_antigos (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_agendamentos_horario ON agendamentos(tenant_id, profissional_id, scheduled_date, start_time) WHERE status IN ('agendado', 'confirmado', 'concluido');
