import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Próximo dia de segunda a sexta (o sábado do seed abre às 08h e fecha às 13h). */
function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
  return isoOf(d);
}

/** Próximo domingo. */
function nextSunday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 0);
  return isoOf(d);
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req };
}

const BOOKING = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Tutor", telefone: "(81) 99999-8888",
  pet_nome: "Rex", pet_porte: "M", pet_especie: "cao",
  servico_id: 1, profissional_id: 1, data: nextWorkday(), hora: "08:00",
  termo_aceito: true, ...over,
});

test("API: seed do piloto carrega serviços, profissionais, produtos e pacotes", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/servicos");
  assert.equal(res.status, 200);
  assert.equal(body.servicos.length, 5);
  const banho = body.servicos.find((a: any) => a.name === "Banho");
  assert.equal(banho.preco_p, 45);
  assert.equal(banho.preco_m, 60);
  assert.equal(banho.preco_g, 80);
  assert.equal(banho.preco_m, 60);
  const prof = await req("/api/public/profissionais");
  assert.equal(prof.body.profissionais.length, 3);
  assert.ok(prof.body.profissionais.some((p: any) => p.name === "Marina Oliveira"));
  const pacotes = await req("/api/public/pacotes");
  assert.equal(pacotes.body.pacotes.length, 3);
  assert.equal(pacotes.body.pacotes[0].nome, "Pacote 4 banhos");
  assert.equal(pacotes.body.pacotes[0].banhos_inclusos, 4);
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
  const pets = await req("/api/owner/pets");
  assert.equal(pets.body.pets.length, 4);
});

test("API: agendamento público cria AGD-N-XXXXXX com pet, termo e preço por porte", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  assert.equal(res.status, 201);
  assert.match(body.identifier, /^AGD-1-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(body.booking.status, "agendado");
  assert.equal(body.total, 60); // Banho porte M
  assert.equal(body.booking.pet_name, undefined, "a resposta pública não traz o pet gravado");
  assert.equal(body.booking.start_time, "08:00");
  assert.equal(body.booking.end_time, "08:45");
  assert.equal(body.sinal_valor, 0);
  assert.equal(body.pix_payload, "");
  assert.equal(body.credito_origem, undefined);
  const p = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ pet_porte: "P", pet_nome: "Bolinha", telefone: "(81) 98888-7777", hora: "09:00" }) });
  assert.equal(p.body.total, 45);
  const g = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ pet_porte: "G", pet_nome: "Thor", telefone: "(81) 97777-6666", hora: "10:00" }) });
  assert.equal(g.body.total, 80);
  const soTelefone = await req("/api/public/meus-agendamentos?telefone=(81) 99999-8888");
  assert.equal(soTelefone.res.status, 400, "só o telefone não lista agendamentos");
  const meus = await req(`/api/public/meus-agendamentos?codigo=${body.identifier}&telefone=(81) 99999-8888`);
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, body.identifier);
});

test("API: agendamento rejeita telefone sem DDD, termo não aceito, pet sem porte e domingo fechado", async () => {
  const { req } = setup();
  const noDdd = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const noTermo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ termo_aceito: false }) });
  assert.equal(noTermo.res.status, 400);
  const noPorte = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ pet_porte: "X" }) });
  assert.equal(noPorte.res.status, 400);
  const domingo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ data: nextSunday() }) });
  assert.equal(domingo.res.status, 400);
  assert.ok(String(domingo.body.error).includes("não abre"));
  const noServico = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ servico_id: 99 }) });
  assert.equal(noServico.res.status, 400);
});

test("API: disponibilidade lista horários com vagas; domingo vem vazio", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const { res, body } = await req(`/api/public/disponibilidade?servico_id=1&profissional_id=1&data=${date}`);
  assert.equal(res.status, 200);
  assert.ok(body.horarios.some((h: any) => h.hora === "08:00"));
  assert.ok(body.horarios.some((h: any) => h.hora === "07:00"));
  assert.equal(body.horarios.find((h: any) => h.hora === "08:00").livres, 1);
  assert.ok(!body.horarios.some((h: any) => h.hora === "20:30"));
  const sunday = await req(`/api/public/disponibilidade?servico_id=1&profissional_id=1&data=${nextSunday()}`);
  assert.deepEqual(sunday.body.horarios, []);
});

test("API: horário ocupado — 2ª reserva no mesmo profissional é recusada", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const first = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor 1", telefone: "(81) 99999-0001", pet_nome: "Dog1", pet_porte: "M",
      servico_id: 1, profissional_id: 1, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(first.res.status, 201);
  const second = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor 2", telefone: "(81) 99999-0002", pet_nome: "Dog2", pet_porte: "P",
      servico_id: 1, profissional_id: 1, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(second.res.status, 409);
  assert.match(String(second.body.error), /Sem vaga/i);
  const cancel = await req(`/api/public/agendamentos/${first.body.identifier}/cancelar`, {
    method: "POST", body: JSON.stringify({ telefone: "(81) 99999-0001" }),
  });
  assert.equal(cancel.res.status, 200);
  const again = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor 2", telefone: "(81) 99999-0002", pet_nome: "Dog2", pet_porte: "P",
      servico_id: 1, profissional_id: 1, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(again.res.status, 201);
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  assert.equal(created.res.status, 201);
  const mine = await req("/api/owner/agendamentos");
  assert.equal(mine.body.agendamentos.length, 1);
  const other = await req("/api/owner/agendamentos", undefined, { "x-facin-tenant": "outro-petshop" });
  assert.equal(other.body.agendamentos.length, 0);
  const svc = await req("/api/owner/servicos", {
    method: "POST",
    body: JSON.stringify({ name: "Serviço da outra", duration: 30, preco_p: 10, preco_m: 10, preco_g: 10 }),
  }, { "x-facin-tenant": "outro-petshop" });
  assert.equal(svc.res.status, 201);
  const mineServicos = await req("/api/public/servicos");
  assert.ok(!mineServicos.body.servicos.some((a: any) => a.name === "Serviço da outra"));
});

test("API: transições de status e conclusão com comissão travada", async () => {
  const { req } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  const id = created.body.booking.id as number;
  const skip = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  assert.equal(skip.res.status, 400);
  const confirm = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal(confirm.res.status, 200);
  const noPay = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido" }) });
  assert.equal(noPay.res.status, 400);
  const done = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  assert.equal(done.res.status, 200);
  assert.equal(done.body.booking.status, "concluido");
  // Marina 30% sobre R$ 60 (Banho M) = R$ 18
  assert.equal(done.body.booking.comissao_valor, 18);
  assert.equal(done.body.booking.forma_pagamento, "pix");
  const back = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal(back.res.status, 400);
});

/** Venda no balcão e avisos de vacina são do plano pago (ativação manual). */
async function ativarPago(req: ReturnType<typeof setup>["req"], tenant = "default") {
  const r = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ tenant, plano: "pago", observacao: "teste" }),
  }, { "x-facin-suporte": "segredo-teste" });
  assert.equal(r.res.status, 200, JSON.stringify(r.body));
}

test("API: venda de produto baixa o estoque, nunca negativo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-teste" });
  await ativarPago(req);
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  const id = created.body.booking.id as number;
  const tooMuch = await req(`/api/owner/agendamentos/${id}/produtos`, { method: "POST", body: JSON.stringify({ produto_id: 1, quantidade: 21, forma_pagamento: "pix" }) });
  assert.equal(tooMuch.res.status, 409);
  const ok = await req(`/api/owner/agendamentos/${id}/produtos`, { method: "POST", body: JSON.stringify({ produto_id: 1, quantidade: 2, forma_pagamento: "pix" }) });
  assert.equal(ok.res.status, 201);
  const produtos = await req("/api/owner/produtos");
  assert.equal(produtos.body.produtos.find((p: any) => p.id === 1).stock, 18);
  const detalhe = await req(`/api/owner/agendamentos/${id}`);
  assert.equal(detalhe.body.produtos.length, 1);
  assert.equal(detalhe.body.produtos[0].quantidade, 2);
});

test("API: caixa do dia soma atendimentos concluídos por forma de pagamento", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ data: date }) });
  const id = created.body.booking.id as number;
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  const before = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(before.body.total, 0);
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  const after = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(after.body.total, 60);
  assert.equal(after.body.por_forma.pix, 60);
  assert.equal(after.body.comissao_por_profissional[0].comissao, 18);
  assert.equal(after.body.comissao_por_profissional[0].profissional_name, "Marina Oliveira");
  const resumo = await req(`/api/owner/resumo?data=${date}`);
  assert.equal(resumo.body.total, 1);
  assert.equal(resumo.body.receita, 60);
});

test("API: carteira de vacina — listar, criar e próxima dose", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-teste" });
  await ativarPago(req);
  const pet = await req("/api/owner/pets/1");
  assert.equal(pet.res.status, 200);
  assert.ok(pet.body.vacinas.length >= 1);
  assert.ok(pet.body.vacinas.some((v: any) => v.nome === "V10"));
  const add = await req("/api/owner/pets/1/vacinas", {
    method: "POST",
    body: JSON.stringify({ nome: "Gripe canina", aplicada_em: "2026-01-10", proxima_dose: "2026-07-10" }),
  });
  assert.equal(add.res.status, 201);
  const again = await req("/api/owner/pets/1");
  assert.ok(again.body.vacinas.some((v: any) => v.nome === "Gripe canina" && v.proxima_dose === "2026-07-10"));
  const alertas = await req("/api/retencao/vacinas?dias=400");
  assert.equal(alertas.res.status, 200);
  assert.ok(alertas.body.lista.length >= 1);
  assert.ok(alertas.body.lista.some((v: any) => v.vacina_nome && v.whatsapp_link.startsWith("https://wa.me/")));
});

test("API: privacidade e health respondem", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.app, "facin-petshop");
  const priv = await req("/privacidade");
  assert.equal(priv.res.status, 200);
});

test("guarda: sem token, /api/owner/* é 401 mesmo sem PIN criado; rotas públicas seguem 200", async () => {
  const { req } = setup();
  const semToken = { authorization: "" };
  const resumo = await req("/api/owner/resumo", undefined, semToken);
  assert.equal(resumo.res.status, 401);
  const caixa = await req("/api/owner/caixa", undefined, semToken);
  assert.equal(caixa.res.status, 401);
  const ajustes = await req("/api/settings", undefined, semToken);
  assert.equal(ajustes.res.status, 401);
  const pub = await req("/api/public/servicos");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.servicos.length, 5);
  const health = await req("/api/health");
  assert.equal(health.res.status, 200);
});

test("guarda: com o token do dono, as rotas do dono respondem 200", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const produtos = await req("/api/owner/produtos");
  assert.equal(produtos.res.status, 200);
});
