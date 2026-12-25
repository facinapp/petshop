-- Schema do piloto pet shop (facin.app) — Hono + D1.
--
-- Domínio: banho, tosa e pacotes. Serviços com preço por porte, pets com
-- tutor, carteira de vacina, profissionais (banhistas e tosadores),
-- produtos no balcão, caixa e comissão. Um agendamento reserva UM serviço
-- num horário, com um profissional, para UM pet.
--
-- Todo tenant (pet shop) vive no mesmo D1 do produto; TODA tabela carrega
-- tenant_id e TODA query filtra por ele. Ver lib/tenancy.ts.
--
-- Status do agendamento:
--   agendado -> confirmado -> concluido
--   agendado/confirmado -> cancelado
-- Concluir exige forma de pagamento e trava a comissão do profissional.
-- Um horário por profissional aceita um pet; sem lista de espera nem capacidade de turma.
CREATE TABLE IF NOT EXISTS _meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
-- Todo pet shop (menos o piloto `default`) tem linha aqui: as rotas públicas
-- de uma loja sem linha respondem 404. Um endereço está em uso quando
-- QUALQUER tabela tem linha com ele (lib/endereco.ts), não só esta.
CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  -- Troca de endereço: uma vez só, antes do plano pago.
  slug_trocado_em TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
-- Endereços antigos: depois de uma troca, o slug de antes fica reservado
-- para sempre (cadastro e troca não pegam; as rotas públicas dele dão 404).
-- Os links, QR codes e cartões antigos nunca abrem a loja de outra pessoa.
CREATE TABLE IF NOT EXISTS slugs_antigos (
  slug TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tenant_contas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL DEFAULT '',
  senha_hash TEXT NOT NULL DEFAULT '',
  google_sub TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_tenant ON tenant_contas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_google ON tenant_contas(google_sub);
CREATE TABLE IF NOT EXISTS owner_auth (
  tenant_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  jwt_secret TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS configuracoes (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  endereco TEXT NOT NULL DEFAULT '',
  antecedencia_minima_min INTEGER NOT NULL DEFAULT 60,
  intervalo_min INTEGER NOT NULL DEFAULT 30,
  horarios TEXT NOT NULL DEFAULT '{}',
  lembrete_janelas TEXT NOT NULL DEFAULT '[1440,120]',
  retorno_dias INTEGER NOT NULL DEFAULT 30,
  sinal_tipo TEXT NOT NULL DEFAULT 'nenhum',
  sinal_valor REAL NOT NULL DEFAULT 0,
  assinatura_nome TEXT NOT NULL DEFAULT '',
  assinatura_preco REAL NOT NULL DEFAULT 0,
  assinatura_banhos_mes INTEGER NOT NULL DEFAULT 0,
  assinatura_ativo INTEGER NOT NULL DEFAULT 0,
  -- Pix do próprio pet shop (sem chave, a agenda não mostra Pix).
  pix_chave TEXT NOT NULL DEFAULT '',
  pix_nome TEXT NOT NULL DEFAULT '',
  pix_cidade TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_configuracoes_tenant ON configuracoes(tenant_id);
CREATE TABLE IF NOT EXISTS profissionais (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#12663D',
  comissao_percent REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_profissionais_tenant ON profissionais(tenant_id);
CREATE TABLE IF NOT EXISTS folgas_profissional (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  profissional_id INTEGER NOT NULL REFERENCES profissionais(id) ON DELETE CASCADE,
  dia_semana INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_folgas_tenant_profissional ON folgas_profissional(tenant_id, profissional_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_folgas_unica ON folgas_profissional(tenant_id, profissional_id, dia_semana);
CREATE TABLE IF NOT EXISTS servicos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  duration INTEGER NOT NULL DEFAULT 60,
  preco_p REAL NOT NULL DEFAULT 0,
  preco_m REAL NOT NULL DEFAULT 0,
  preco_g REAL NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#12663D',
  category TEXT NOT NULL DEFAULT 'banho',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_servicos_tenant ON servicos(tenant_id);
CREATE TABLE IF NOT EXISTS tutores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  nao_receber_whatsapp INTEGER NOT NULL DEFAULT 0,
  assinante INTEGER NOT NULL DEFAULT 0,
  assinatura_desde TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tutores_tenant ON tutores(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tutores_tenant_phone ON tutores(tenant_id, phone);
CREATE TABLE IF NOT EXISTS pets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  tutor_id INTEGER NOT NULL REFERENCES tutores(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  especie TEXT NOT NULL DEFAULT 'cao',
  raca TEXT NOT NULL DEFAULT '',
  porte TEXT NOT NULL DEFAULT 'M',
  peso REAL NOT NULL DEFAULT 0,
  observacoes TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pets_tenant ON pets(tenant_id);
CREATE INDEX IF NOT EXISTS idx_pets_tutor ON pets(tenant_id, tutor_id);
CREATE TABLE IF NOT EXISTS vacinas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  pet_id INTEGER NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  nome TEXT NOT NULL DEFAULT '',
  aplicada_em TEXT NOT NULL DEFAULT '',
  proxima_dose TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vacinas_tenant ON vacinas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_vacinas_pet ON vacinas(tenant_id, pet_id);
CREATE INDEX IF NOT EXISTS idx_vacinas_proxima ON vacinas(tenant_id, proxima_dose);
CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_produtos_tenant ON produtos(tenant_id);
CREATE TABLE IF NOT EXISTS pacotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  nome TEXT NOT NULL DEFAULT '',
  banhos_inclusos INTEGER NOT NULL DEFAULT 0,
  preco REAL NOT NULL DEFAULT 0,
  validade_dias INTEGER NOT NULL DEFAULT 30,
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pacotes_tenant ON pacotes(tenant_id);
CREATE TABLE IF NOT EXISTS pacotes_tutores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  tutor_id INTEGER NOT NULL REFERENCES tutores(id) ON DELETE CASCADE,
  pacote_id INTEGER NOT NULL REFERENCES pacotes(id) ON DELETE CASCADE,
  creditos_restantes INTEGER NOT NULL DEFAULT 0,
  comprado_em TEXT NOT NULL DEFAULT (date('now')),
  valido_ate TEXT NOT NULL DEFAULT '',
  forma_pagamento TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pacotes_tutores_tenant ON pacotes_tutores(tenant_id, tutor_id);
CREATE TABLE IF NOT EXISTS assinaturas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  tutor_id INTEGER NOT NULL REFERENCES tutores(id) ON DELETE CASCADE,
  banhos_mes INTEGER NOT NULL DEFAULT 0,
  preco_mensal REAL NOT NULL DEFAULT 0,
  inicio TEXT NOT NULL DEFAULT (date('now')),
  ativa INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_assinaturas_tenant ON assinaturas(tenant_id, tutor_id);
CREATE TABLE IF NOT EXISTS assinatura_pagamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  tutor_id INTEGER NOT NULL REFERENCES tutores(id) ON DELETE CASCADE,
  mes TEXT NOT NULL DEFAULT '',
  valor REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_assinatura_pagamentos_tenant ON assinatura_pagamentos(tenant_id, tutor_id);
CREATE TABLE IF NOT EXISTS agendamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  identifier TEXT NOT NULL DEFAULT '',
  tutor_id INTEGER NOT NULL DEFAULT 0,
  pet_id INTEGER NOT NULL DEFAULT 0,
  servico_id INTEGER NOT NULL DEFAULT 0,
  profissional_id INTEGER NOT NULL DEFAULT 0,
  scheduled_date TEXT NOT NULL DEFAULT '',
  start_time TEXT NOT NULL DEFAULT '',
  end_time TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'agendado',
  origem TEXT NOT NULL DEFAULT 'agendamento_publico',
  observacoes TEXT NOT NULL DEFAULT '',
  termo_aceito INTEGER NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT DEFAULT '',
  comissao_valor REAL NOT NULL DEFAULT 0,
  credito_origem TEXT NOT NULL DEFAULT 'avulso',
  sinal_valor REAL NOT NULL DEFAULT 0,
  sinal_status TEXT NOT NULL DEFAULT '',
  sinal_pix TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agendamentos_tenant ON agendamentos(tenant_id);
CREATE INDEX IF NOT EXISTS idx_agendamentos_tenant_date ON agendamentos(tenant_id, scheduled_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agendamentos_tenant_identifier ON agendamentos(tenant_id, identifier);
CREATE INDEX IF NOT EXISTS idx_agendamentos_pet ON agendamentos(tenant_id, pet_id);
-- Um pet por horário e profissional: dois pedidos ao mesmo tempo para o
-- mesmo horário não passam os dois (o código confere antes, o índice segura
-- a corrida). Cancelados não contam.
CREATE UNIQUE INDEX IF NOT EXISTS idx_agendamentos_horario ON agendamentos(tenant_id, profissional_id, scheduled_date, start_time)
  WHERE status IN ('agendado', 'confirmado', 'concluido');
CREATE TABLE IF NOT EXISTS agendamento_produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  agendamento_id INTEGER NOT NULL REFERENCES agendamentos(id) ON DELETE CASCADE,
  produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
  quantidade INTEGER NOT NULL DEFAULT 1,
  preco_unitario REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agendamento_produtos_tenant ON agendamento_produtos(tenant_id, agendamento_id);
CREATE TABLE IF NOT EXISTS lembretes_fila (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  agendamento_id INTEGER NOT NULL REFERENCES agendamentos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL DEFAULT 'lembrete',
  janela_min INTEGER,
  mensagem TEXT NOT NULL DEFAULT '',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lembretes_fila_unico
  ON lembretes_fila(tenant_id, agendamento_id, tipo, janela_min);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_tenant ON lembretes_fila(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_apt ON lembretes_fila(agendamento_id);
CREATE TABLE IF NOT EXISTS mensagens_agendadas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  titulo TEXT NOT NULL DEFAULT '',
  mensagem TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'manual',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'agendada',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS mensagem_envios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  mensagem_id INTEGER NOT NULL REFERENCES mensagens_agendadas(id) ON DELETE CASCADE,
  tutor_id INTEGER NOT NULL REFERENCES tutores(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mensagem_envios_tenant ON mensagem_envios(tenant_id, mensagem_id);

-- Onda PLG: plano por tenant e contador mensal (ver migrations/004-plano.sql).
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
-- Limite de tentativas de login e cadastro (core/limite.ts). Ver migrations/005-seguranca.sql.
CREATE TABLE IF NOT EXISTS tentativas_login (
  chave TEXT PRIMARY KEY,
  tentativas INTEGER NOT NULL DEFAULT 0,
  janela_inicio INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate INTEGER NOT NULL DEFAULT 0
);
