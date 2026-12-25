import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

/** tutor_id pelo painel: a resposta pública não traz dado do tutor. */
async function tutorDoAgendamento(req: Awaited<ReturnType<typeof setup>>["req"], bookingId: number): Promise<number> {
  const detalhe = await req(`/api/owner/agendamentos/${bookingId}`);
  assert.equal(detalhe.res.status, 200, JSON.stringify(detalhe.body));
  return detalhe.body.tutor_id as number;
}

async function loginAs(req: Awaited<ReturnType<typeof setup>>["req"], email: string, senha: string, nomePetshop: string) {
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email, senha, nome_petshop: nomePetshop }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

test("fase3: cadastro cria tenant com seed próprio e slug único; login por e-mail e senha", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@petflor.com", "senha123", "Pet Shop Flor");
  assert.equal(tenant, "pet-shop-flor");
  const servicos = await req(`/api/public/servicos?tenant=${tenant}`, undefined, auth(token));
  assert.equal(servicos.body.servicos.length, 5);
  const piloto = await req("/api/public/servicos");
  assert.equal(piloto.body.servicos.length, 5);
  const dupe = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@petflor.com", senha: "outra123", nome_petshop: "Outro" }),
  });
  assert.equal(dupe.res.status, 409);
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@petflor.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, "pet-shop-flor");
  const wrong = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@petflor.com", senha: "errada" }),
  });
  assert.equal(wrong.res.status, 401);
});

test("fase3: trocar o slug move o tenant sem perder os dados", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@petflor.com", "senha123", "Pet Shop Flor");
  const servicosTenant = await req(`/api/public/servicos?tenant=${tenant}`);
  const servicoId = (servicosTenant.body.servicos.find((a: any) => a.name === "Banho") as any).id as number;
  const profsTenant = await req(`/api/public/profissionais?tenant=${tenant}`);
  const profissionalId = (profsTenant.body.profissionais.find((p: any) => p.name === "Marina Oliveira") as any).id as number;
  const booked = await req("/api/public/agendamentos?tenant=pet-shop-flor", {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor", telefone: "(81) 99999-1111", pet_nome: "Lulu", pet_porte: "P",
      servico_id: servicoId, profissional_id: profissionalId,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  }, auth(token));
  assert.equal(booked.res.status, 201);
  const slug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "flor-pets" }),
  }, { ...auth(token), "x-facin-tenant": tenant });
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "flor-pets");
  const meus = await req(`/api/public/meus-agendamentos?codigo=${booked.body.identifier}&telefone=(81) 99999-1111&tenant=flor-pets`);
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, booked.body.identifier);
  const stale = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(token), "x-facin-tenant": "flor-pets" });
  assert.equal(stale.res.status, 401);
  const relogin = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@petflor.com", senha: "senha123" }),
  });
  assert.equal(relogin.res.status, 200);
  assert.equal(relogin.body.tenant, "flor-pets");
  const bad = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(relogin.body.token as string), "x-facin-tenant": "flor-pets" });
  assert.equal(bad.res.status, 400);
});

test("fase3: pacote dá crédito — o dono aplica o pacote no agendamento online: R$ 0 e gasta 1 crédito", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor Pacote", telefone: "(81) 99999-2222", pet_nome: "Mel", pet_porte: "M",
      servico_id: 1, profissional_id: 1, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  const tutorId = await tutorDoAgendamento(req, booked.body.booking.id);
  const compra = await req(`/api/owner/tutores/${tutorId}/pacote`, {
    method: "POST",
    body: JSON.stringify({ pacote_id: 1, forma_pagamento: "pix" }),
  });
  assert.equal(compra.res.status, 201);
  const comPacote = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor Pacote", telefone: "(81) 99999-2222", pet_nome: "Mel", pet_porte: "M",
      servico_id: 1, profissional_id: 1, data: date, hora: "09:30", termo_aceito: true,
    }),
  });
  assert.equal(comPacote.res.status, 201);
  // A agenda pública não gasta o pacote sozinha (quem agenda só prova que
  // sabe o telefone): sai avulso, e o dono aplica o crédito no painel.
  assert.equal(comPacote.body.credito_origem, undefined);
  assert.equal(comPacote.body.total, 60);
  assert.equal((await req(`/api/owner/tutores/${tutorId}/pacotes`)).body.pacotes[0].creditos_restantes, 4);
  const usar = await req(`/api/owner/agendamentos/${comPacote.body.booking.id}/usar-credito`, { method: "POST" });
  assert.equal(usar.res.status, 200, JSON.stringify(usar.body));
  assert.equal(usar.body.credito_origem, "pacote");
  assert.equal(usar.body.booking.total, 0);
  const pacotes = await req(`/api/owner/tutores/${tutorId}/pacotes`);
  assert.equal(pacotes.body.pacotes[0].creditos_restantes, 3);
  const deNovo = await req(`/api/owner/agendamentos/${comPacote.body.booking.id}/usar-credito`, { method: "POST" });
  assert.equal(deNovo.res.status, 400, "o mesmo agendamento não gasta dois créditos");
  const cancel = await req(`/api/owner/agendamentos/${comPacote.body.booking.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelado" }),
  });
  assert.equal(cancel.res.status, 200);
  const depois = await req(`/api/owner/tutores/${tutorId}/pacotes`);
  assert.equal(depois.body.pacotes[0].creditos_restantes, 4);
});

test("fase3: assinatura ativa cobre o banho; pagamento mensal é registrado", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor Assinatura", telefone: "(81) 99999-3333", pet_nome: "Bob", pet_porte: "M",
      servico_id: 1, profissional_id: 1, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  const tutorId = await tutorDoAgendamento(req, booked.body.booking.id);
  const ass = await req(`/api/owner/tutores/${tutorId}/assinatura`, {
    method: "POST",
    body: JSON.stringify({ banhos_mes: 8, preco_mensal: 260 }),
  });
  assert.equal(ass.res.status, 201);
  const comAssinatura = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor Assinatura", telefone: "(81) 99999-3333", pet_nome: "Bob", pet_porte: "M",
      servico_id: 1, profissional_id: 1, data: date, hora: "09:30", termo_aceito: true,
    }),
  });
  assert.equal(comAssinatura.res.status, 201);
  assert.equal(comAssinatura.body.total, 60, "a agenda pública não usa a assinatura sozinha");
  const usar = await req(`/api/owner/agendamentos/${comAssinatura.body.booking.id}/usar-credito`, { method: "POST" });
  assert.equal(usar.res.status, 200, JSON.stringify(usar.body));
  assert.equal(usar.body.credito_origem, "assinatura");
  assert.equal(usar.body.booking.total, 0);
  const pag = await req(`/api/owner/tutores/${tutorId}/assinatura-pagamento`, {
    method: "POST",
    body: JSON.stringify({ mes: date.slice(0, 7), valor: 260, forma_pagamento: "pix" }),
  });
  assert.equal(pag.res.status, 201);
  const pagBad = await req(`/api/owner/tutores/${tutorId}/assinatura-pagamento`, {
    method: "POST",
    body: JSON.stringify({ mes: "janeiro", valor: 260, forma_pagamento: "pix" }),
  });
  assert.equal(pagBad.res.status, 400);
});

test("fase3: sinal fixo sem Pix configurado fica isento; com sinal, a fila é gerada", async () => {
  const { req } = setup();
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 10 }),
  });
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor Sinal", telefone: "(81) 99999-4444", pet_nome: "Nina", pet_porte: "P",
      servico_id: 1, profissional_id: 1, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  assert.equal(booked.body.sinal_valor, 10);
  assert.equal((await req(`/api/owner/agendamentos/${booked.body.booking.id}`)).body.sinal_status, "isento");
  assert.equal(booked.body.pix_payload, "");
  const fila = await req("/api/lembretes");
  assert.equal(fila.body.fila.length, 3);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "confirmacao").length, 1);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "lembrete").length, 2);
  assert.ok(fila.body.fila[0].whatsapp_link.startsWith("https://wa.me/55"));
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST",
    body: JSON.stringify({ agendamento_id: booked.body.booking.id }),
  });
  assert.equal(gerar.body.total, 3);
  const fila2 = await req("/api/lembretes");
  assert.equal(fila2.body.fila.length, 3);
  const conf = fila.body.fila.find((f: any) => f.tipo === "confirmacao");
  const enviado = await req(`/api/lembretes/${conf.id}/enviado`, { method: "POST" });
  assert.equal(enviado.res.status, 200);
  const detalhe = await req(`/api/owner/agendamentos/${booked.body.booking.id}`);
  assert.equal(detalhe.body.status, "confirmado");
});

test("fase3: opt-out de WhatsApp não gera fila; retorno lista quem sumiu", async () => {
  const { req } = setup();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor Sumido", telefone: "(81) 99999-5555", pet_nome: "Max", pet_porte: "G",
      servico_id: 1, profissional_id: 1, data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  });
  const bookingId = booked.body.booking.id as number;
  const tutorId = await tutorDoAgendamento(req, bookingId);
  await req(`/api/owner/tutores/${tutorId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST", body: JSON.stringify({ agendamento_id: bookingId }),
  });
  assert.equal(gerar.body.total, 0);
  await req(`/api/owner/agendamentos/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  await req(`/api/owner/agendamentos/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  const retorno = await req("/api/retencao/retorno");
  assert.equal(retorno.body.lista.length, 0);
  await req(`/api/owner/tutores/${tutorId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: false }),
  });
  const retorno2 = await req("/api/retencao/retorno");
  assert.equal(retorno2.body.lista.length, 0);
});

test("fase3: vitrine /p/<slug> é pública e isolada por tenant", async () => {
  const { req } = setup();
  const { tenant } = await loginAs(req, "dona@petflor.com", "senha123", "Pet Shop Flor");
  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.res.status, 200);
  assert.equal(loja.body.tenant, tenant);
  const servicos = await req(`/api/public/servicos?tenant=${tenant}`);
  assert.equal(servicos.body.servicos.length, 5);
  const authCfg = await req("/api/public/auth-config");
  assert.equal(authCfg.body.google, false, "sem GOOGLE_CLIENT_ID o botão do Google não aparece");
  assert.equal(authCfg.body.pin, true);
});
