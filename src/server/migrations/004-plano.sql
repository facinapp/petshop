-- Onda PLG (pet shop): plano por tenant, contador mensal de atendimentos
-- concluídos e carência do soft-paywall. Ativação do plano é manual.
-- Aplicar: npx wrangler d1 execute db-petshop --remote --file=src/server/migrations/004-plano.sql
-- O schema.sql é a fonte da verdade nos testes.
CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis' CHECK (plano IN ('gratis', 'pago')),
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT '',
  observacao TEXT NOT NULL DEFAULT '',
  usuarios_extras INTEGER NOT NULL DEFAULT 0,
  unidades_extras INTEGER NOT NULL DEFAULT 0,
  carencia_mes TEXT NOT NULL DEFAULT '',
  carencia_inicio TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  agendamento_id INTEGER NOT NULL,
  pet_id INTEGER NOT NULL DEFAULT 0,
  mes TEXT NOT NULL,
  concluido_em TEXT NOT NULL,
  PRIMARY KEY (tenant_id, agendamento_id)
);
CREATE INDEX IF NOT EXISTS idx_uso_mensal_mes ON uso_mensal(tenant_id, mes);
