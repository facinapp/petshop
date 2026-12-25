import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import { bindDatabase } from "./db.ts";
import {
  estadoDoPlano, mesDoPetShop, registrarAtendimentoConcluido, usoDoMes,
} from "./lib/plano.ts";
import { PLANO_CONFIG } from "./lib/plano-config.ts";

const SUPORTE = "segredo-suporte";
const TETO = PLANO_CONFIG.gratis.atendimentosPorMes;

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Próximo dia de segunda a sexta (o sábado fecha às 13h no seed). */
function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
  return isoOf(d);
}

function setup(envExtra: Record<string, unknown> = { FACIN_SUPORTE_TOKEN: SUPORTE }) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { db, sqlite, req };
}

type Req = ReturnType<typeof setup>["req"];

let hora = 8;
function proximaHora(): string {
  const h = 8 + (hora++ % 12);
  return `${String(h).padStart(2, "0")}:00`;
}

async function agendar(req: Req, opts: { tenant?: string; prof?: number; hora?: string } = {}) {
  const qs = opts.tenant ? `?tenant=${opts.tenant}` : "";
  let servicoId = 1;
  let profissionalId = opts.prof ?? 1;
  if (opts.tenant) {
    servicoId = (await req(`/api/public/servicos${qs}`)).body.servicos[0].id;
    profissionalId = (await req(`/api/public/profissionais${qs}`)).body.profissionais[0].id;
  }
  return req(`/api/public/agendamentos${qs}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor Teste", telefone: "(81) 99999-8888",
      pet_nome: "Rex", pet_porte: "M", pet_especie: "cao",
      servico_id: servicoId, profissional_id: profissionalId,
      data: nextWorkday(), hora: opts.hora ?? proximaHora(), termo_aceito: true,
    }),
  });
}

async function concluir(req: Req, id: number, headers?: Record<string, string>) {
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) }, headers);
  return req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  }, headers);
}

/** Preenche o mês corrente com `n` atendimentos já concluídos (ids fictícios). */
function preencherUso(sqlite: ReturnType<typeof setup>["sqlite"], tenant: string, n: number, mes = mesDoPetShop(new Date())) {
  const stmt = sqlite.prepare(
    "INSERT INTO uso_mensal (tenant_id, agendamento_id, pet_id, mes, concluido_em) VALUES (?, ?, 1, ?, ?)",
  );
  for (let i = 0; i < n; i++) stmt.run(tenant, 900000 + i, mes, new Date().toISOString());
}

async function ativar(req: Req, tenant: string, plano: "pago" | "gratis") {
  const r = await req("/api/suporte/plano", {
    method: "POST", body: JSON.stringify({ tenant, plano, observacao: "pagamento conferido" }),
  }, { "x-facin-suporte": SUPORTE });
  assert.equal(r.res.status, 200, JSON.stringify(r.body));
  return r;
}

test("plano: contador incrementa só na conclusão e uma única vez por agendamento", async () => {
  const { req, db } = setup();
  const criado = await agendar(req);
  assert.equal(criado.res.status, 201);
  const id = criado.body.booking.id as number;

  assert.equal((await req("/api/owner/plano")).body.uso, 0, "criar não conta");
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal((await req("/api/owner/plano")).body.uso, 0, "confirmar não conta");

  const fim = await req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  });
  assert.equal(fim.res.status, 200);
  const plano = await req("/api/owner/plano");
  assert.equal(plano.body.uso, 1);
  assert.equal(plano.body.teto, TETO);
  assert.equal(plano.body.plano, "gratis");

  bindDatabase(db);
  assert.equal(await registrarAtendimentoConcluido("default", { id, pet_id: 1 }), false, "segunda vez é ignorada");
  const repetido = await req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  });
  assert.equal(repetido.res.status, 400);
  assert.equal((await req("/api/owner/plano")).body.uso, 1);

  const cancelado = await agendar(req);
  await req(`/api/owner/agendamentos/${cancelado.body.booking.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "cancelado" }) });
  assert.equal((await req("/api/owner/plano")).body.uso, 1, "cancelado não conta");
});

test("plano: virada de mês zera a contagem, no fuso de São Paulo", async () => {
  const { db } = setup();
  bindDatabase(db);
  // 31/03 às 23h30 em São Paulo já é 01/04 em UTC: ainda conta em março.
  const fimDeMarco = new Date("2026-04-01T02:30:00Z");
  assert.equal(mesDoPetShop(fimDeMarco), "2026-03");
  for (let id = 1; id <= 5; id++) {
    assert.equal(await registrarAtendimentoConcluido("default", { id, pet_id: id }, fimDeMarco), true);
  }
  assert.equal((await estadoDoPlano("default", fimDeMarco)).uso, 5);

  const abril = new Date("2026-04-01T12:00:00Z");
  const estadoAbril = await estadoDoPlano("default", abril);
  assert.equal(estadoAbril.mes, "2026-04");
  assert.equal(estadoAbril.uso, 0);
  assert.equal(await usoDoMes("default", "2026-03"), 5, "histórico do mês anterior fica guardado");
});

test("plano: teto atingido abre carência de 72h e nada é bloqueado", async () => {
  const { req, sqlite } = setup();
  preencherUso(sqlite, "default", TETO - 1);
  const criado = await agendar(req);
  const antes = Date.now();
  assert.equal((await concluir(req, criado.body.booking.id)).res.status, 200);

  const plano = await req("/api/owner/plano");
  assert.equal(plano.body.uso, TETO);
  assert.equal(plano.body.estado, "carencia");
  const horas = (new Date(plano.body.carencia_fim).getTime() - antes) / 3_600_000;
  assert.ok(horas > 71.9 && horas <= 72.01, `carência de ${horas}h`);

  assert.equal((await agendar(req)).res.status, 201, "público segue aceitando na carência");
  const painel = await req("/api/owner/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Outro Tutor", telefone: "(81) 98888-7777", pet_nome: "Mel", pet_porte: "P",
      servico_id: 1, profissional_id: 2, data: nextWorkday(), hora: "15:00",
    }),
  });
  assert.equal(painel.res.status, 201, JSON.stringify(painel.body));
});

test("plano: fim da carência bloqueia só NOVO agendamento; agenda, caixa e leitura seguem", async () => {
  const { req, sqlite } = setup();
  const marcado = await agendar(req, { hora: "09:00" });
  const marcadoId = marcado.body.booking.id as number;
  preencherUso(sqlite, "default", TETO);
  await req("/api/owner/plano");
  const passou = new Date(Date.now() - (PLANO_CONFIG.carenciaHoras + 1) * 3_600_000).toISOString();
  sqlite.prepare("UPDATE tenant_plano SET carencia_inicio = ? WHERE tenant_id = 'default'").run(passou);

  const plano = await req("/api/owner/plano");
  assert.equal(plano.body.estado, "bloqueado");

  const publico = await agendar(req);
  assert.equal(publico.res.status, 403);
  assert.equal(publico.body.codigo, "limite_do_mes");
  assert.match(publico.body.error, /WhatsApp/);
  const painel = await req("/api/owner/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Outro Tutor", telefone: "(81) 98888-7777", pet_nome: "Mel", pet_porte: "P",
      servico_id: 1, profissional_id: 2, data: nextWorkday(), hora: "15:00",
    }),
  });
  assert.equal(painel.res.status, 403);
  assert.match(painel.body.error, /já marcados seguem normais/);

  assert.equal((await concluir(req, marcadoId)).res.status, 200, "atendimento já marcado conclui");
  assert.equal((await req(`/api/owner/caixa?data=${nextWorkday()}`)).body.total, 60);
  assert.equal((await req("/api/owner/agendamentos")).res.status, 200);
  assert.equal((await req("/api/owner/pets")).res.status, 200);
  assert.equal((await req("/api/owner/pets/1")).body.vacinas.length >= 1, true, "carteira de vacina nunca some");
});

test("plano: pago é ilimitado e nunca bloqueia; ativação só com o segredo do suporte", async () => {
  const { req, sqlite } = setup();
  const negado = await req("/api/suporte/plano", {
    method: "POST", body: JSON.stringify({ tenant: "default", plano: "pago" }),
  }, { "x-facin-suporte": "errado" });
  assert.equal(negado.res.status, 401);

  preencherUso(sqlite, "default", TETO * 3);
  const ativado = await ativar(req, "default", "pago");
  assert.equal(ativado.body.plano, "pago");
  assert.equal(ativado.body.origem, "manual");
  assert.ok(ativado.body.ativado_em);

  const plano = await req("/api/owner/plano");
  assert.equal(plano.body.ilimitado, true);
  assert.equal(plano.body.teto, null);
  assert.equal(plano.body.estado, "livre");
  assert.equal(plano.body.uso, TETO * 3);
  assert.equal((await agendar(req)).res.status, 201);

  const semSegredo = setup({});
  const fechado = await semSegredo.req("/api/suporte/plano", {
    method: "POST", body: JSON.stringify({ tenant: "default", plano: "pago" }),
  }, { "x-facin-suporte": "" });
  assert.equal(fechado.res.status, 404, "sem segredo configurado a rota não existe");
});

test("plano: recursos pagos ficam travados no grátis sem apagar dado", async () => {
  const { req } = setup();
  const vac = await req("/api/retencao/vacinas?dias=400");
  assert.equal(vac.res.status, 200);
  assert.equal(vac.body.bloqueado, true);
  assert.equal(vac.body.lista.length, 0);
  assert.ok((await req("/api/owner/pets/1")).body.vacinas.length >= 1, "ficha do pet mantém a carteira");

  const criado = await agendar(req);
  const venda = await req(`/api/owner/agendamentos/${criado.body.booking.id}/produtos`, {
    method: "POST", body: JSON.stringify({ produto_id: 1, quantidade: 1, forma_pagamento: "pix" }),
  });
  assert.equal(venda.res.status, 403);
  assert.equal(venda.body.recurso, "venda_balcao");
  assert.equal((await req("/api/owner/produtos")).res.status, 200, "estoque segue legível");

  await ativar(req, "default", "pago");
  const vacPago = await req("/api/retencao/vacinas?dias=400");
  assert.equal(vacPago.body.bloqueado, false);
  assert.ok(vacPago.body.lista.length >= 1);
});

test("plano: tenant A não enxerga nem afeta o uso do tenant B", async () => {
  const { req, sqlite } = setup();
  const cadA = await req("/api/auth/cadastro", {
    method: "POST", body: JSON.stringify({ email: "a@pet.com", senha: "senha123", nome_petshop: "Pet A" }),
  });
  const cadB = await req("/api/auth/cadastro", {
    method: "POST", body: JSON.stringify({ email: "b@pet.com", senha: "senha123", nome_petshop: "Pet B" }),
  });
  const authA = { authorization: `Bearer ${cadA.body.token}`, "x-facin-tenant": cadA.body.tenant };
  const authB = { authorization: `Bearer ${cadB.body.token}`, "x-facin-tenant": cadB.body.tenant };

  const criado = await agendar(req, { tenant: cadA.body.tenant });
  assert.equal(criado.res.status, 201, JSON.stringify(criado.body));
  assert.equal((await concluir(req, criado.body.booking.id, authA)).res.status, 200);

  assert.equal((await req("/api/owner/plano", undefined, authA)).body.uso, 1);
  assert.equal((await req("/api/owner/plano", undefined, authB)).body.uso, 0);
  const cruzado = await req("/api/owner/plano", undefined, { ...authA, "x-facin-tenant": cadB.body.tenant });
  assert.equal(cruzado.res.status, 401);

  preencherUso(sqlite, cadA.body.tenant, TETO);
  await req("/api/owner/plano", undefined, authA);
  sqlite.prepare("UPDATE tenant_plano SET carencia_inicio = '2000-01-01T00:00:00.000Z' WHERE tenant_id = ?").run(cadA.body.tenant);
  assert.equal((await req("/api/owner/plano", undefined, authA)).body.estado, "bloqueado");
  assert.equal((await agendar(req, { tenant: cadA.body.tenant })).res.status, 403);
  assert.equal((await agendar(req, { tenant: cadB.body.tenant })).res.status, 201, "bloqueio de A não toca B");
  assert.equal((await req("/api/owner/plano", undefined, authB)).body.estado, "livre");
});

test("plano: marca facin aparece no grátis e some no pago, por tenant", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST", body: JSON.stringify({ email: "m@pet.com", senha: "senha123", nome_petshop: "Pet Marca" }),
  });
  const outro = cad.body.tenant as string;

  const gratis = await req("/api/public/loja");
  assert.equal(gratis.body.marca_facin, true);
  assert.equal(gratis.body.marca_texto, "Banho marcado com o facin");
  const confirmGratis = await agendar(req);
  assert.equal(confirmGratis.body.marca_facin, true);

  await ativar(req, "default", "pago");
  const pago = await req("/api/public/loja");
  assert.equal(pago.body.marca_facin, false);
  assert.equal(pago.body.marca_texto, "");
  assert.equal((await agendar(req)).body.marca_facin, false);

  assert.equal((await req(`/api/public/loja?tenant=${outro}`)).body.marca_facin, true, "pago de um não tira a marca do outro");
});
