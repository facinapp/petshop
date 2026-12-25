import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { bindDatabase } from "./db.ts";
import { hashPin } from "./core/cripto.ts";
import { aplicarCredito, cancelBooking, createBooking } from "./lib/create-booking.ts";

// Rodada 3 da revisão independente: o que ainda impedia vender. Cada teste
// falha no código de antes da correção. Os pedidos vão SEM o token
// automático: cada chamada leva só o que o teste passa.

const SUPORTE = "segredo-do-suporte-de-teste-0123456789";
const CLIENTE_GOOGLE = "cliente.apps.googleusercontent.com";

function proximoDiaUtil(dias = 1): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite, db, env };
}

let contas = 0;
async function criarPetshop(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const email = `dona-r3-${n}@petshop.com`;
  const r = await req("POST", "/api/auth/cadastro", { email, senha: "senha123", nome_petshop: nome }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function primeiros(req: ReturnType<typeof setup>["req"], tenant: string) {
  const s = await req("GET", `/api/public/servicos?tenant=${tenant}`);
  const p = await req("GET", `/api/public/profissionais?tenant=${tenant}`);
  return { servico: s.body.servicos[0].id as number, profissional: p.body.profissionais[0].id as number };
}

function reserva(servico: number, profissional: number, extra: Record<string, unknown> = {}) {
  return {
    nome: "Tutor Teste", telefone: "(81) 99999-1000", pet_nome: "Rex", pet_porte: "M",
    servico_id: servico, profissional_id: profissional, data: proximoDiaUtil(), hora: "08:00",
    termo_aceito: true, ...extra,
  };
}

/** Google de mentira: o token é "sub|email" e o tokeninfo devolve isso como verificado. */
function googleFalso(t: { after: (fn: () => void) => void }) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    const token = new URL(String(url)).searchParams.get("id_token") ?? "";
    const [sub, email] = token.split("|");
    return new Response(JSON.stringify({
      aud: CLIENTE_GOOGLE, iss: "accounts.google.com", email_verified: "true",
      exp: String(Math.floor(Date.now() / 1000) + 600), email, sub, name: "Alguém",
    }), { status: 200 });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
}

test("google: id plantado na conta da vítima + Google verdadeiro do atacante (outro e-mail) não entra", async (t) => {
  googleFalso(t);
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: CLIENTE_GOOGLE });
  const vitima = await criarPetshop(req, "Pet Shop Plantio");
  // O código antigo gravava o google_sub de um token sem assinatura.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-atacante' WHERE email = ?").run(vitima.email);
  const ataque = await req("POST", "/api/auth/google", { id_token: "sub-do-atacante|atacante@gmail.com" });
  assert.equal(ataque.status, 409, JSON.stringify(ataque.body));
  assert.equal(ataque.body.token, undefined);
  // Com o e-mail certo (a própria dona ligou o Google dela), entra.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-da-dona' WHERE email = ?").run(vitima.email);
  const dona = await req("POST", "/api/auth/google", { id_token: `sub-da-dona|${vitima.email.toUpperCase()}` });
  assert.equal(dona.status, 200, JSON.stringify(dona.body));
  assert.equal(dona.body.tenant, vitima.tenant);
  // Depois do roteiro (google_sub zerado), a conta só do Google volta a entrar
  // pelo Google que prova o e-mail; outro e-mail não; a conta com senha segue 409.
  sqlite.prepare("INSERT INTO tenants (tenant_id, nome) VALUES ('so-google', 'Só Google')").run();
  sqlite.prepare("INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES ('so-google', 'sogoogle@gmail.com', 'Só Google', '', '')").run();
  assert.equal((await req("POST", "/api/auth/google", { id_token: "sub-outro|outro@gmail.com" })).status, 201);
  const volta = await req("POST", "/api/auth/google", { id_token: "sub-sogoogle|sogoogle@gmail.com" });
  assert.equal(volta.status, 200, JSON.stringify(volta.body));
  assert.equal(volta.body.tenant, "so-google");
  sqlite.prepare("UPDATE tenant_contas SET google_sub = '' WHERE email = ?").run(vitima.email);
  assert.equal((await req("POST", "/api/auth/google", { id_token: `sub-novo|${vitima.email}` })).status, 409);
});

test("PIN: novo tem 6 a 8 dígitos; trocar pede o PIN atual ou a senha e derruba os tokens antigos; PIN antigo de 4 ainda entra", async () => {
  const { req, sqlite } = setup();
  const loja = await criarPetshop(req, "Pet Shop PIN");
  // Só o token não cria o PIN de uma conta com senha (token vazado não planta acesso).
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "135790" }, loja.auth)).status, 401);
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "1357", senha: "senha123" }, loja.auth)).status, 400);
  const criado = await req("PUT", "/api/owner/pin", { pin: "135790", senha: "senha123" }, loja.auth);
  assert.equal(criado.status, 200, JSON.stringify(criado.body));
  const auth2 = { authorization: `Bearer ${criado.body.token}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("GET", "/api/owner/resumo", undefined, loja.auth)).status, 401, "o token de antes da troca ainda vale");
  assert.equal((await req("GET", "/api/owner/resumo", undefined, auth2)).status, 200);
  // Trocar sem comprovar: 401, e o PIN não muda.
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "246810" }, auth2)).status, 401);
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "246810", pin_atual: "000000" }, auth2)).status, 401);
  const trocado = await req("PUT", "/api/owner/pin", { pin: "246810", pin_atual: "135790" }, auth2);
  assert.equal(trocado.status, 200, JSON.stringify(trocado.body));
  assert.equal((await req("POST", "/api/owner/login", { pin: "135790" }, { "x-facin-tenant": loja.tenant })).status, 401);
  assert.equal((await req("POST", "/api/owner/login", { pin: "246810" }, { "x-facin-tenant": loja.tenant })).status, 200);
  // Um PIN antigo de 4 dígitos continua entrando até o dono trocar.
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("4321"), loja.tenant);
  assert.equal((await req("POST", "/api/owner/login", { pin: "4321" }, { "x-facin-tenant": loja.tenant })).status, 200);
});

test("piloto: sem o segredo do suporte, nem banco vazio deixa um anônimo criar o PIN do default", async () => {
  const semSegredo = setup();
  assert.equal((semSegredo.sqlite.prepare("SELECT COUNT(*) AS n FROM owner_auth").get() as { n: number }).n, 0);
  const anonimo = await semSegredo.req("POST", "/api/owner/setup", { pin: "123456" });
  assert.equal(anonimo.status, 404);
  assert.equal((semSegredo.sqlite.prepare("SELECT COUNT(*) AS n FROM owner_auth").get() as { n: number }).n, 0);

  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "chute" })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": SUPORTE })).status, 200);
  assert.equal((await req("POST", "/api/owner/login", { pin: "123456" })).status, 200);
  // O suporte também dá o acesso de um pet shop sem PIN nem conta (roteiro, passo 3).
  sqlite.prepare("INSERT INTO tenants (tenant_id, nome) VALUES ('loja-antiga', 'Loja Antiga')").run();
  const acesso = await req("POST", "/api/suporte/acesso", { tenant: "loja-antiga", pin: "778899" }, { "x-facin-suporte": SUPORTE });
  assert.equal(acesso.status, 200, JSON.stringify(acesso.body));
  assert.equal((await req("POST", "/api/owner/login", { pin: "778899" }, { "x-facin-tenant": "loja-antiga" })).status, 200);
  assert.equal((await req("POST", "/api/suporte/acesso", { tenant: "nao-existe", pin: "778899" }, { "x-facin-suporte": SUPORTE })).status, 404);
  // Chutar o segredo tem limite.
  const chutes = [];
  for (let i = 0; i < 7; i++) chutes.push((await req("POST", "/api/suporte/plano", { tenant: "x", plano: "pago" }, { "x-facin-suporte": `chute-${i}`, "cf-connecting-ip": "203.0.113.200" })).status);
  assert.ok(chutes.includes(429), JSON.stringify(chutes));
});

test("público: erro de formulário não conta no limite; a consulta bloqueada numa loja não bloqueia outra", async () => {
  const { req } = setup();
  const a = await criarPetshop(req, "Pet Shop Wifi A");
  const b = await criarPetshop(req, "Pet Shop Wifi B");
  const doA = await primeiros(req, a.tenant);
  const ip = { "cf-connecting-ip": "203.0.113.120" };
  for (let i = 0; i < 35; i++) {
    const r = await req("POST", `/api/public/agendamentos?tenant=${a.tenant}`, reserva(doA.servico, doA.profissional, { termo_aceito: false }), ip);
    assert.equal(r.status, 400);
  }
  const certo = await req("POST", `/api/public/agendamentos?tenant=${a.tenant}`, reserva(doA.servico, doA.profissional), ip);
  assert.equal(certo.status, 201, JSON.stringify(certo.body));
  // 20 consultas na loja A esgotam a chave de A; a loja B segue respondendo.
  const ipC = { "cf-connecting-ip": "203.0.113.121" };
  for (let i = 0; i < 20; i++) {
    await req("GET", `/api/public/meus-agendamentos?codigo=AGD-${i + 1}-ABCDEF&telefone=81911110000&tenant=${a.tenant}`, undefined, ipC);
  }
  assert.equal((await req("GET", `/api/public/meus-agendamentos?codigo=AGD-1-ABCDEF&telefone=81911110000&tenant=${a.tenant}`, undefined, ipC)).status, 429);
  assert.equal((await req("GET", `/api/public/meus-agendamentos?codigo=AGD-1-ABCDEF&telefone=81911110000&tenant=${b.tenant}`, undefined, ipC)).status, 200);
});

test("código: com o telefone da vítima e o próprio código, adivinhar o código do vizinho falha", async () => {
  const { req, sqlite } = setup();
  const loja = await criarPetshop(req, "Pet Shop Vizinho");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const vitima = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, {
    nome: "Vítima", telefone: "(81) 97777-1111", hora: "09:00",
  }));
  assert.equal(vitima.status, 201);
  const meu = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, {
    nome: "Atacante", telefone: "(81) 96666-2222", hora: "10:00",
  }));
  assert.equal(meu.status, 201);
  const codigo = String(meu.body.identifier);
  assert.match(codigo, /^AGD-\d+-[A-HJ-NP-Z2-9]{6}$/);
  const [prefixo, numero, sufixo] = codigo.split("-");
  const vizinho = Number(numero) - 1;
  for (const chute of [`${prefixo}-${vizinho}`, `${prefixo}-${vizinho}-${sufixo}`, `${prefixo}-${vizinho}-AAAAAA`]) {
    const r = await req("POST", `/api/public/agendamentos/${chute}/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 97777-1111" });
    assert.notEqual(r.status, 200, chute);
  }
  const status = sqlite.prepare("SELECT status FROM agendamentos WHERE identifier = ?").get(vitima.body.identifier) as { status: string };
  assert.equal(status.status, "agendado", "o agendamento da vítima foi cancelado por chute");

  // Código antigo (sem sufixo): a agenda pública recusa e manda falar com a loja; o dono ainda vê.
  sqlite.prepare("UPDATE agendamentos SET identifier = 'AGD-7' WHERE identifier = ?").run(vitima.body.identifier);
  const antigo = await req("GET", `/api/public/meus-agendamentos?codigo=AGD-7&telefone=81977771111&tenant=${loja.tenant}`);
  assert.equal(antigo.status, 400);
  assert.match(String(antigo.body.error), /fale com o pet shop/i);
  const cancelarAntigo = await req("POST", `/api/public/agendamentos/AGD-7/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 97777-1111" });
  assert.equal(cancelarAntigo.status, 400);
  const painel = await req("GET", `/api/owner/agendamentos?data=${proximoDiaUtil()}`, undefined, loja.auth);
  assert.ok(JSON.stringify(painel.body).includes("AGD-7"));
});

test("endereço antigo: depois da troca fica reservado; cadastro e outra troca não pegam, e a vitrine dele dá 404", async () => {
  const { req, sqlite } = setup();
  const flor = await criarPetshop(req, "Pet Flor");
  assert.equal(flor.tenant, "pet-flor");
  const troca = await req("POST", "/api/auth/slug", { slug: "flor-nova" }, flor.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  const outro = await criarPetshop(req, "Pet Flor");
  assert.notEqual(outro.tenant, "pet-flor", "o cadastro novo pegou o endereço antigo");
  const terceiro = await criarPetshop(req, "Pet Terceiro");
  assert.equal((await req("POST", "/api/auth/slug", { slug: "pet-flor" }, terceiro.auth)).status, 409);
  assert.equal((await req("GET", "/api/public/loja?tenant=pet-flor")).status, 404);
  const { servico, profissional } = await primeiros(req, "flor-nova");
  assert.equal((await req("POST", "/api/public/agendamentos?tenant=pet-flor", reserva(servico, profissional))).status, 404);
  for (const tabela of ["tenants", "tutores", "agendamentos", "tenant_plano"]) {
    assert.equal((sqlite.prepare(`SELECT COUNT(*) AS n FROM ${tabela} WHERE tenant_id = 'pet-flor'`).get() as { n: number }).n, 0, tabela);
  }
});

test("corridas: usar o crédito, cancelar e marcar o mesmo horário ao mesmo tempo valem uma vez só", async () => {
  const { req, sqlite, db } = setup();
  const loja = await criarPetshop(req, "Pet Shop Corrida");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const marcado = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, { telefone: "(81) 95555-0001", hora: "09:00" }));
  assert.equal(marcado.status, 201);
  const ag = sqlite.prepare("SELECT id, tutor_id FROM agendamentos WHERE identifier = ?").get(marcado.body.identifier) as { id: number; tutor_id: number };
  const pacote = sqlite.prepare("SELECT id FROM pacotes WHERE tenant_id = ? ORDER BY id LIMIT 1").get(loja.tenant) as { id: number };
  assert.equal((await req("POST", `/api/owner/tutores/${ag.tutor_id}/pacote`, { pacote_id: pacote.id, forma_pagamento: "pix" }, loja.auth)).status, 201);
  const creditos = () => (sqlite.prepare("SELECT SUM(creditos_restantes) AS n FROM pacotes_tutores WHERE tutor_id = ?").get(ag.tutor_id) as { n: number }).n;
  const antes = creditos();
  bindDatabase(db);
  const usos = await Promise.all(Array.from({ length: 4 }, () => aplicarCredito(loja.tenant, ag.id)));
  assert.equal(usos.filter((r) => r.ok).length, 1, JSON.stringify(usos));
  assert.equal(creditos(), antes - 1, "toque duplo gastou mais de um crédito");

  const cancelamentos = await Promise.all(Array.from({ length: 4 }, () => cancelBooking(loja.tenant, ag.id)));
  assert.equal(cancelamentos.filter(Boolean).length, 1);
  assert.equal(creditos(), antes, "cancelar em paralelo devolveu o crédito mais de uma vez");

  const entrada = (telefone: string) => ({
    tenant: loja.tenant, nome: "Corrida", telefone, petNome: "Bidu", petPorte: "M",
    servicoId: servico, profissionalId: profissional, data: proximoDiaUtil(), hora: "11:00", termoAceito: true,
  });
  const reservas = await Promise.all(Array.from({ length: 3 }, (_, i) => createBooking(entrada(`(81) 94444-000${i}`), {})));
  assert.equal(reservas.filter((r) => r.ok).length, 1, JSON.stringify(reservas));
  const noHorario = sqlite.prepare(
    "SELECT COUNT(*) AS n FROM agendamentos WHERE tenant_id = ? AND profissional_id = ? AND start_time = '11:00' AND status = 'agendado'",
  ).get(loja.tenant, profissional) as { n: number };
  assert.equal(noHorario.n, 1);
});

test("público: telefone de um tutor que já existe não grava observações na ficha dele", async () => {
  const { req, sqlite } = setup();
  const loja = await criarPetshop(req, "Pet Shop Ficha");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  assert.equal((await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, { telefone: "(81) 93333-1234", hora: "08:00" }))).status, 201);
  const ataque = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, {
    telefone: "(81) 93333-1234", pet_nome: "Lixo", pet_observacoes: "texto do atacante", hora: "09:00",
  }));
  assert.equal(ataque.status, 201);
  const pet = sqlite.prepare("SELECT observacoes FROM pets WHERE tenant_id = ? AND name = 'Lixo'").get(loja.tenant) as { observacoes: string };
  assert.equal(pet.observacoes, "");
  const ag = sqlite.prepare("SELECT observacoes FROM agendamentos WHERE identifier = ?").get(ataque.body.identifier) as { observacoes: string };
  assert.match(ag.observacoes, /texto do atacante/);
});
