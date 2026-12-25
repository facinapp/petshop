import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra nunca
// alcança os dados de outro pet shop. Aqui o pedido vai SEM o token
// automático dos outros testes: cada chamada leva só o que o teste passa.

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
  return { req, sqlite };
}

let contas = 0;
async function criarPetshop(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const r = await req("POST", "/api/auth/cadastro", {
    email: `dona${n}@petshop.com`, senha: "senha123", nome_petshop: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email: `dona${n}@petshop.com`, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function primeiros(req: ReturnType<typeof setup>["req"], tenant: string) {
  const s = await req("GET", `/api/public/servicos?tenant=${tenant}`);
  const p = await req("GET", `/api/public/profissionais?tenant=${tenant}`);
  return {
    servico: s.body.servicos[0].id as number,
    profissional: p.body.profissionais[0].id as number,
    profissionais: (p.body.profissionais as Array<{ id: number }>).map((x) => x.id),
  };
}

function reserva(servico: number, profissional: number, extra: Record<string, unknown> = {}) {
  return {
    nome: "Tutor Teste", telefone: "(81) 99999-1000", pet_nome: "Rex", pet_porte: "M",
    servico_id: servico, profissional_id: profissional, data: proximoDiaUtil(), hora: "08:00",
    termo_aceito: true, ...extra,
  };
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail da dona não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "x", email: "dona@petshop.com", email_verified: true }),
  });
  assert.equal(semId.status, 503);

  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarPetshop(req, "Pet Shop da Vítima");
  const r = await req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "x", email: vitima.email, email_verified: true }),
  });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
});

test("setup: PIN de outro pet shop dá 404; pet shop cadastrado sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": "petshop-alheio" });
  assert.equal(naoExiste.status, 404);
  const vitima = await criarPetshop(req, "Pet Shop Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 401);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN do pet shop foi gravado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com o piloto já tendo dono, o `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 404);
  // Logada na conta, a dona cria o PIN dela; trocar o PIN existente não dá.
  const proprio = await req("POST", "/api/owner/setup", { pin: "8642" }, vitima.auth);
  assert.equal(proprio.status, 200, JSON.stringify(proprio.body));
  const troca = await req("POST", "/api/owner/setup", { pin: "1111" }, vitima.auth);
  assert.equal(troca.status, 409);
  const entra = await req("POST", "/api/owner/login", { pin: "8642" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(entra.status, 200);
});

test("guarda: sem token é 401 mesmo sem PIN; token de outro pet shop também", async () => {
  const { req } = setup();
  assert.equal((await req("GET", "/api/owner/resumo")).status, 401);
  assert.equal((await req("GET", "/api/settings")).status, 401);
  const a = await criarPetshop(req, "Pet Shop A");
  const b = await criarPetshop(req, "Pet Shop B");
  assert.equal((await req("GET", "/api/owner/tutores", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("GET", "/api/settings", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/owner/tutores", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  // Cloudflare Access não abre mais nada, nem com as variáveis antigas.
  const access = await req("GET", "/api/owner/tutores", undefined, { "x-facin-tenant": a.tenant, "cf-access-jwt-assertion": "a.b.c" });
  assert.equal(access.status, 401);
  assert.equal((await req("GET", "/api/owner/tutores", undefined, a.auth)).status, 200);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "2468" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "2468" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);
  assert.match(String(bloqueado.body.error), /tentativas|minuto/i);

  const loja = await criarPetshop(req, "Pet Shop Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_petshop: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_petshop: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("isolamento: remarcar com profissional de outro pet shop é recusado e nomes alheios não vazam", async () => {
  const { req, sqlite } = setup();
  const a = await criarPetshop(req, "Pet Shop Isola A");
  const b = await criarPetshop(req, "Pet Shop Isola B");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  sqlite.prepare("UPDATE profissionais SET name = 'Profissional Secreta' WHERE id = ?").run(doB.profissional);
  const marcado = await req("POST", `/api/public/agendamentos?tenant=${a.tenant}`, reserva(doA.servico, doA.profissional));
  assert.equal(marcado.status, 201, JSON.stringify(marcado.body));
  const remarcar = await req("POST", `/api/public/agendamentos/${marcado.body.identifier}/remarcar?tenant=${a.tenant}`, {
    telefone: "(81) 99999-1000", data: proximoDiaUtil(), hora: "10:00", profissional_id: doB.profissional,
  });
  assert.equal(remarcar.status, 400);
  const salvo = sqlite.prepare("SELECT profissional_id FROM agendamentos WHERE identifier = ? AND tenant_id = ?")
    .get(marcado.body.identifier, a.tenant) as { profissional_id: number };
  assert.equal(salvo.profissional_id, doA.profissional);

  // Uma linha antiga que aponte para o profissional de B não mostra o nome dele no painel de A.
  sqlite.prepare("UPDATE agendamentos SET profissional_id = ? WHERE identifier = ? AND tenant_id = ?")
    .run(doB.profissional, marcado.body.identifier, a.tenant);
  const lista = await req("GET", "/api/owner/agendamentos", undefined, a.auth);
  assert.equal(lista.status, 200);
  assert.ok(!JSON.stringify(lista.body).includes("Profissional Secreta"), "nome do profissional de outro pet shop vazou");
});

test("público: meus agendamentos pelo telefone não devolve observações, valores nem dados do tutor", async () => {
  const { req } = setup();
  const loja = await criarPetshop(req, "Pet Shop Privado");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, {
    nome: "Maria Sigilo", telefone: "(81) 98888-7777", pet_nome: "Thor",
    pet_observacoes: "alergia a shampoo", observacoes: "cão bravo, usar focinheira",
  }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const meus = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&tenant=${loja.tenant}`);
  assert.equal(meus.status, 200);
  assert.equal(meus.body.agendamentos.length, 1);
  const texto = JSON.stringify(meus.body);
  for (const proibido of ["alergia", "focinheira", "Maria Sigilo", "81988887777", "observacoes", "sinal_pix", "total", "Thor"]) {
    assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
  }
  assert.equal(meus.body.agendamentos[0].identifier, r.body.identifier);
});

test("pix: pet shop cadastrado nunca usa o Pix do Worker; usa o dele", async () => {
  const { req } = setup({ FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_PIX_NOME: "FACIN", FACIN_PIX_CIDADE: "RECIFE" });
  const loja = await criarPetshop(req, "Pet Shop Pix");
  assert.equal((await req("PUT", "/api/settings", { sinal_tipo: "fixo", sinal_valor: 10 }, loja.auth)).status, 200);
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const agendar = (hora: string, telefone: string) => req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`,
    reserva(servico, profissional, { hora, telefone }));
  const semPix = await agendar("08:00", "(81) 97777-0001");
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.pix_payload, "", "não pode cair no Pix do Worker");
  const vitrine = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(vitrine.body.pix.configurado, false);

  assert.equal((await req("PUT", "/api/settings", { pix_chave: "chave errada" }, loja.auth)).status, 400);
  const salvo = await req("PUT", "/api/settings", { pix_chave: "dona@petshoppix.com", pix_nome: "Pet Shop Pix", pix_cidade: "RECIFE" }, loja.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  const comPix = await agendar("10:00", "(81) 97777-0002");
  assert.equal(comPix.status, 201);
  assert.ok(String(comPix.body.pix_payload).includes("dona@petshoppix.com"));
  assert.ok(!String(comPix.body.pix_payload).includes("123e4567"));
  assert.equal((await req("GET", `/api/public/loja?tenant=${loja.tenant}`)).body.pix.configurado, true);
});

test("nome: FACIN_SHOP_NAME do Worker não aparece no lugar do nome de outro pet shop", async () => {
  const { req, sqlite } = setup({ FACIN_SHOP_NAME: "Pet Shop do Worker" });
  const loja = await criarPetshop(req, "Pet Shop Próprio");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const r = await req("POST", "/api/owner/agendamentos", reserva(servico, profissional), loja.auth);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const fila = sqlite.prepare("SELECT mensagem FROM lembretes_fila WHERE tenant_id = ?").all(loja.tenant) as Array<{ mensagem: string }>;
  assert.ok(fila.length > 0);
  for (const item of fila) assert.ok(!item.mensagem.includes("Pet Shop do Worker"), item.mensagem);
  const resumo = await req("GET", "/api/owner/resumo", undefined, loja.auth);
  assert.equal(resumo.body.shopName, "Pet Shop Próprio");
});

test("identificador: agendamentos ao mesmo tempo não repetem o AGD-N nem dão erro", async () => {
  const { req } = setup();
  const a = await criarPetshop(req, "Pet Shop Um");
  const b = await criarPetshop(req, "Pet Shop Dois");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  const pedidos = [0, 1, 2, 3, 4, 5].map((i) => {
    const loja = i < 4 ? a : b;
    const ids = i < 4 ? doA : doB;
    return req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(ids.servico, ids.profissional, {
      nome: `Tutor ${i}`, telefone: `(81) 96666-000${i}`, hora: `${String(8 + i).padStart(2, "0")}:00`,
    }));
  });
  const respostas = await Promise.all(pedidos);
  for (const r of respostas) assert.equal(r.status, 201, JSON.stringify(r.body));
  const ids = respostas.map((r) => r.body.identifier as string);
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);
});

test("plano: o dono não marca o pago; só o suporte com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarPetshop(req, "Pet Shop Plano");
  const dono = await req("POST", "/api/owner/plano", { plano: "pago" }, loja.auth);
  assert.equal(dono.status, 403);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "gratis");
  const semSegredo = await req("POST", "/api/suporte/plano", { tenant: loja.tenant, plano: "pago" }, { "x-facin-suporte": "chute" });
  assert.equal(semSegredo.status, 401);
  const suporte = await req("POST", "/api/suporte/plano", { tenant: loja.tenant, plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(suporte.status, 200);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "pago");
});

test("endereço: troca uma vez só, leva plano e uso junto, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarPetshop(req, "Pet Shop Endereço");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await req("PATCH", `/api/owner/agendamentos/${r.body.booking.id}/status`, { status: "confirmado" }, loja.auth);
  const concluido = await req("PATCH", `/api/owner/agendamentos/${r.body.booking.id}/status`, { status: "concluido", forma_pagamento: "pix" }, loja.auth);
  assert.equal(concluido.status, 200, JSON.stringify(concluido.body));
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES (?, 'gratis')").run(loja.tenant);
  // Linha solta do endereço novo (ex.: plano criado antes): a troca não pode quebrar.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('endereco-novo', 'pago')").run();
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  for (const tabela of ["tenant_plano", "uso_mensal", "agendamentos", "owner_auth", "pets", "tutores", "configuracoes"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(loja.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const uso = sqlite.prepare("SELECT COUNT(*) as n FROM uso_mensal WHERE tenant_id = 'endereco-novo'").get() as { n: number };
  assert.equal(uso.n, 1);
  const plano = sqlite.prepare("SELECT plano FROM tenant_plano WHERE tenant_id = 'endereco-novo'").get() as { plano: string };
  assert.equal(plano.plano, "gratis", "a linha solta do endereço novo virou o plano do pet shop");
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarPetshop(req, "Pet Shop Pago");
  await req("POST", "/api/suporte/plano", { tenant: paga.tenant, plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);

  // Sem linha em `tenants` (ex.: o piloto), a troca é recusada.
  const { req: req2, sqlite: sqlite2 } = setup();
  sqlite2.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', '', 'segredo-piloto-teste')").run();
  sqlite2.prepare("DELETE FROM tenants WHERE tenant_id = 'default'").run();
  const { signOwnerToken } = await import("./core/cripto.ts");
  const tokenPiloto = await signOwnerToken("segredo-piloto-teste", "default");
  const semLinha = await req2("POST", "/api/auth/slug", { slug: "piloto-novo" }, { authorization: `Bearer ${tokenPiloto}` });
  assert.equal(semLinha.status, 403);
});
