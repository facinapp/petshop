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

// Segredo do suporte: só com ele o piloto `default` ganha o primeiro PIN.
const SUPORTE = "segredo-do-suporte-de-teste-0123456789";
const COM_SUPORTE = { "x-facin-suporte": SUPORTE };

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: SUPORTE, ...envExtra };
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
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": "petshop-alheio", ...COM_SUPORTE });
  assert.equal(naoExiste.status, 404);
  const vitima = await criarPetshop(req, "Pet Shop Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 404);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN do pet shop foi gravado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "123456" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // O piloto sem PIN também não cria PIN sem o segredo do suporte.
  const piloto = await req("POST", "/api/owner/setup", { pin: "123456" });
  assert.equal(piloto.status, 404);
  // Logada na conta, a dona cria o PIN dela com a senha; trocar pede o PIN atual ou a senha.
  const semSenha = await req("POST", "/api/owner/setup", { pin: "864200" }, vitima.auth);
  assert.equal(semSenha.status, 401, "só o token não cria o PIN de uma conta com senha");
  const proprio = await req("POST", "/api/owner/setup", { pin: "864200", senha: "senha123" }, vitima.auth);
  assert.equal(proprio.status, 200, JSON.stringify(proprio.body));
  const novoAuth = { authorization: `Bearer ${proprio.body.token}`, "x-facin-tenant": vitima.tenant };
  const troca = await req("POST", "/api/owner/setup", { pin: "111111" }, novoAuth);
  assert.equal(troca.status, 401);
  const entra = await req("POST", "/api/owner/login", { pin: "864200" }, { "x-facin-tenant": vitima.tenant });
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
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246800" }, COM_SUPORTE)).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "111111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "246800" }, { "cf-connecting-ip": "203.0.113.10" });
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

test("público: só o telefone não lista nada; código + telefone devolve só data, hora, serviço e status", async () => {
  const { req } = setup();
  const loja = await criarPetshop(req, "Pet Shop Privado");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, {
    nome: "Maria Sigilo", telefone: "(81) 98888-7777", pet_nome: "Thor",
    pet_observacoes: "alergia a shampoo", observacoes: "cão bravo, usar focinheira",
  }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const soTelefone = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&tenant=${loja.tenant}`);
  assert.equal(soTelefone.status, 400);
  assert.equal(soTelefone.body.agendamentos, undefined);
  const outroCodigo = await req("GET", `/api/public/meus-agendamentos?codigo=AGD-999-ABCDEF&telefone=81988887777&tenant=${loja.tenant}`);
  assert.deepEqual(outroCodigo.body.agendamentos, []);
  const meus = await req("GET", `/api/public/meus-agendamentos?codigo=${r.body.identifier}&telefone=81988887777&tenant=${loja.tenant}`);
  assert.equal(meus.status, 200);
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, r.body.identifier);
  // Remarcar no mesmo horário devolvia o agendamento inteiro (nome, pet, observações, Pix).
  const remarcar = await req("POST", `/api/public/agendamentos/${r.body.identifier}/remarcar?tenant=${loja.tenant}`, {
    telefone: "(81) 98888-7777", data: proximoDiaUtil(), hora: "08:00",
  });
  assert.equal(remarcar.status, 200, JSON.stringify(remarcar.body));
  for (const resposta of [r.body, meus.body, remarcar.body]) {
    const texto = JSON.stringify(resposta);
    for (const proibido of ["alergia", "focinheira", "Maria Sigilo", "81988887777", "observacoes", "Thor", "tutor", "credito_origem"]) {
      assert.ok(!texto.includes(proibido), `vazou ${proibido}: ${texto}`);
    }
  }
  const passado = await req("POST", `/api/public/agendamentos/${r.body.identifier}/remarcar?tenant=${loja.tenant}`, {
    telefone: "(81) 98888-7777", data: "2020-01-06", hora: "09:00",
  });
  assert.equal(passado.status, 400, "remarcar para o passado");
  const cancelar = await req("POST", `/api/public/agendamentos/${r.body.identifier}/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 98888-7777" });
  assert.equal(cancelar.status, 200);
  assert.deepEqual(Object.keys(cancelar.body), ["ok"]);
});

test("público: agendar com o telefone de outro tutor não muda o cadastro nem gasta o pacote dele", async () => {
  const { req, sqlite } = setup();
  const loja = await criarPetshop(req, "Pet Shop Pacote");
  const { servico, profissional, profissionais } = await primeiros(req, loja.tenant);
  const primeiro = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, {
    nome: "Ana Real", telefone: "(81) 95555-1234", pet_nome: "Pipoca", pet_raca: "Poodle",
    pet_observacoes: "alergia a frango", hora: "08:00",
  }));
  assert.equal(primeiro.status, 201, JSON.stringify(primeiro.body));
  const tutor = sqlite.prepare("SELECT id FROM tutores WHERE tenant_id = ? AND phone = '81955551234'").get(loja.tenant) as { id: number };
  const compra = await req("POST", `/api/owner/tutores/${tutor.id}/pacote`, { pacote_id: (sqlite.prepare("SELECT id FROM pacotes WHERE tenant_id = ? ORDER BY id LIMIT 1").get(loja.tenant) as { id: number }).id, forma_pagamento: "pix" }, loja.auth);
  assert.equal(compra.status, 201, JSON.stringify(compra.body));
  const creditos = () => (sqlite.prepare("SELECT creditos_restantes AS n FROM pacotes_tutores WHERE tutor_id = ?").get(tutor.id) as { n: number }).n;
  const antes = creditos();

  const ataque = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, {
    nome: "Fulano Falso", telefone: "(81) 95555-1234", pet_nome: "Pipoca", pet_raca: "", pet_porte: "G",
    pet_observacoes: "", hora: "10:00",
  }));
  assert.equal(ataque.status, 201, JSON.stringify(ataque.body));
  assert.equal(creditos(), antes, "a agenda pública gastou o pacote do tutor");
  assert.ok(Number(ataque.body.total) > 0);
  assert.equal(ataque.body.credito_origem, undefined);
  assert.ok(!JSON.stringify(ataque.body).includes("Ana Real"));
  const salvo = sqlite.prepare("SELECT name FROM tutores WHERE id = ?").get(tutor.id) as { name: string };
  assert.equal(salvo.name, "Ana Real");
  const pet = sqlite.prepare("SELECT raca, porte, observacoes FROM pets WHERE tenant_id = ? AND tutor_id = ? AND name = 'Pipoca'").get(loja.tenant, tutor.id) as { raca: string; porte: string; observacoes: string };
  assert.deepEqual({ ...pet }, { raca: "Poodle", porte: "M", observacoes: "alergia a frango" });
  // pet_id de outro pet do pet shop não é aceito na agenda pública.
  const outroPet = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, {
    telefone: "(81) 95555-9999", pet_nome: "Novo", pet_id: 1, hora: "11:00",
  }));
  assert.equal(outroPet.status, 201, JSON.stringify(outroPet.body));
  // Sem vaga: nada do tutor nem do pet fica gravado.
  for (const id of profissionais) {
    await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, id, { telefone: `(81) 94444-000${id % 10}`, hora: "13:00" }));
  }
  const semVaga = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, {
    nome: "Fulano Falso", telefone: "(81) 95555-1234", pet_nome: "Pipoca", hora: "13:00",
  }));
  assert.equal(semVaga.status, 409);
  assert.ok(!JSON.stringify(semVaga.body).includes("Tutor Teste"), "o 409 não traz o nome de quem ocupa o horário");
  const nova = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissional, {
    nome: "Ninguém", telefone: "(81) 93333-0000", pet_nome: "Fantasma", hora: "13:00",
  }));
  assert.equal(nova.status, 409);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM tutores WHERE phone = '81933330000'").get().n, 0);
});

test("público: loja que não existe dá 404 sem criar linha; agendar (30/h) e consultar (20/15 min) têm limite por IP", async () => {
  const { req, sqlite } = setup();
  for (const rota of ["/api/public/loja", "/api/public/servicos", "/api/public/pacotes"]) {
    assert.equal((await req("GET", `${rota}?tenant=loja-fantasma`)).status, 404, rota);
  }
  const fantasma = await req("POST", "/api/public/agendamentos?tenant=loja-fantasma", reserva(1, 1));
  assert.equal(fantasma.status, 404);
  for (const tabela of ["tenant_plano", "tutores", "pets", "agendamentos", "configuracoes"]) {
    const n = (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${tabela} WHERE tenant_id = 'loja-fantasma'`).get() as { n: number }).n;
    assert.equal(n, 0, `${tabela} ganhou linha de uma loja que não existe`);
  }

  const loja = await criarPetshop(req, "Pet Shop Limite");
  const { servico, profissionais } = await primeiros(req, loja.tenant);
  const ip = { "cf-connecting-ip": "203.0.113.77" };
  const respostas = [];
  for (let i = 0; i < 31; i++) {
    const hora = `${String(8 + Math.floor(i / profissionais.length)).padStart(2, "0")}:00`;
    respostas.push(await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissionais[i % profissionais.length], {
      telefone: `(81) 92222-00${String(i).padStart(2, "0")}`, hora,
    }), ip));
  }
  assert.equal(respostas.slice(0, 30).filter((r) => r.status === 201).length, 30, JSON.stringify(respostas.map((r) => r.body)));
  assert.equal(respostas[30].status, 429);
  const outroIp = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, reserva(servico, profissionais[0], {
    telefone: "(81) 92222-0999", hora: "19:00",
  }), { "cf-connecting-ip": "203.0.113.78" });
  assert.equal(outroIp.status, 201, "o limite é por IP, não trava a loja");

  const consultas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("GET", `/api/public/meus-agendamentos?codigo=AGD-${i + 1}-ABCDEF&telefone=81911110000&tenant=${loja.tenant}`, undefined, { "cf-connecting-ip": "203.0.113.90" })));
  assert.ok(consultas.filter((r) => r.status !== 429).length <= 20, "consultas em paralelo passaram do limite");
  const cancelar = await req("POST", `/api/public/agendamentos/AGD-1-ABCDEF/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 91111-0000" }, { "cf-connecting-ip": "203.0.113.90" });
  assert.equal(cancelar.status, 429);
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
  // Linha grátis solta do endereço novo (plano lido antes da loja existir):
  // é a única que a troca pode apagar.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano, carencia_mes) VALUES ('endereco-novo', 'gratis', '2026-01')").run();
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
  const carencia = sqlite.prepare("SELECT carencia_mes FROM tenant_plano WHERE tenant_id = 'endereco-novo'").get() as { carencia_mes: string };
  assert.equal(carencia.carencia_mes, "", "a linha solta não foi trocada pela do pet shop");
  // Token de antes da troca não vale mais.
  assert.equal((await req("GET", "/api/owner/tutores", undefined, loja.auth)).status, 401);
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarPetshop(req, "Pet Shop Pago");
  await req("POST", "/api/suporte/plano", { tenant: paga.tenant, plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);

  // Um plano PAGO solto no endereço de destino não é linha "à toa": 409.
  const outra = await criarPetshop(req, "Pet Shop Destino Pago");
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('destino-pago', 'pago')").run();
  assert.equal((await req("POST", "/api/auth/slug", { slug: "destino-pago" }, outra.auth)).status, 409);
  assert.equal((sqlite.prepare("SELECT plano FROM tenant_plano WHERE tenant_id = 'destino-pago'").get() as { plano: string }).plano, "pago");

  // Sem linha em `tenants` (ex.: o piloto), a troca é recusada.
  const { req: req2, sqlite: sqlite2 } = setup();
  sqlite2.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', '', 'segredo-piloto-teste')").run();
  sqlite2.prepare("DELETE FROM tenants WHERE tenant_id = 'default'").run();
  const { signOwnerToken } = await import("./core/cripto.ts");
  const tokenPiloto = await signOwnerToken("segredo-piloto-teste", "default");
  const semLinha = await req2("POST", "/api/auth/slug", { slug: "piloto-novo" }, { authorization: `Bearer ${tokenPiloto}` });
  assert.equal(semLinha.status, 403);
});

/** Pet shop antigo (setup de PIN de antes do /comecar): dados e acesso, sem linha em `tenants`. */
function criarOrfao(sqlite: ReturnType<typeof setup>["sqlite"], tenant: string) {
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, 'hash-do-pin', ?)").run(tenant, `segredo-${tenant}`);
  sqlite.prepare("INSERT INTO configuracoes (tenant_id, nome, pix_chave) VALUES (?, 'Pet Shop Antigo', 'antigo@pix.com')").run(tenant);
  sqlite.prepare("INSERT INTO tutores (tenant_id, name, phone) VALUES (?, 'Cliente da Vítima', '81900001111')").run(tenant);
}

function contar(sqlite: ReturnType<typeof setup>["sqlite"], tabela: string, tenant: string): number {
  return (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${tabela} WHERE tenant_id = ?`).get(tenant) as { n: number }).n;
}

test("endereço em uso: troca para o slug de um pet shop antigo sem linha em tenants dá 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  criarOrfao(sqlite, "vitima2");
  const atacante = await criarPetshop(req, "Pet Shop Atacante");
  const troca = await req("POST", "/api/auth/slug", { slug: "vitima2" }, atacante.auth);
  assert.equal(troca.status, 409, JSON.stringify(troca.body));
  const auth = sqlite.prepare("SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = 'vitima2'").get() as { pin_hash: string; jwt_secret: string };
  assert.deepEqual({ ...auth }, { pin_hash: "hash-do-pin", jwt_secret: "segredo-vitima2" });
  assert.equal((sqlite.prepare("SELECT pix_chave FROM configuracoes WHERE tenant_id = 'vitima2'").get() as { pix_chave: string }).pix_chave, "antigo@pix.com");
  assert.equal(contar(sqlite, "tutores", "vitima2"), 1);
  assert.ok(contar(sqlite, "tutores", atacante.tenant) === 0 || !JSON.stringify(
    (await req("GET", "/api/owner/tutores", undefined, atacante.auth)).body).includes("Cliente da Vítima"));
  // O atacante segue no endereço dele, com a troca ainda disponível.
  assert.equal((await req("GET", "/api/owner/tutores", undefined, atacante.auth)).status, 200);
  // Só uma tabela com linha já basta (ex.: só tutores).
  sqlite.prepare("INSERT INTO tutores (tenant_id, name, phone) VALUES ('so-tutores', 'X', '81900002222')").run();
  assert.equal((await req("POST", "/api/auth/slug", { slug: "so-tutores" }, atacante.auth)).status, 409);
});

test("endereço em uso: cadastro com o nome de um pet shop antigo não recebe o token dele", async () => {
  const { req, sqlite } = setup();
  criarOrfao(sqlite, "vitima");
  const r = await req("POST", "/api/auth/cadastro", { email: "atacante@x.com", senha: "senha123", nome_petshop: "Vitima" }, { "cf-connecting-ip": "198.51.100.200" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.notEqual(r.body.tenant, "vitima");
  const comoVitima = await req("GET", "/api/owner/tutores", undefined, { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": "vitima" });
  assert.equal(comoVitima.status, 401);
  const proprios = await req("GET", "/api/owner/tutores", undefined, { authorization: `Bearer ${r.body.token}` });
  assert.ok(!JSON.stringify(proprios.body).includes("Cliente da Vítima"));
  assert.equal((sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'vitima'").get() as { jwt_secret: string }).jwt_secret, "segredo-vitima");
  assert.equal(contar(sqlite, "tenant_contas", "vitima"), 0, "a conta nova não foi ligada ao pet shop antigo");
});

test("migração 005: cria a linha em tenants dos pet shops antigos (menos o piloto)", async () => {
  const { sqlite } = setup();
  criarOrfao(sqlite, "antigo");
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', '', 'x')").run();
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("./migrations/005-seguranca.sql", import.meta.url), "utf-8");
  const backfill = sql.split("\n").find((l) => l.startsWith("INSERT OR IGNORE INTO tenants"));
  assert.ok(backfill);
  sqlite.exec(backfill!);
  sqlite.exec(backfill!);
  assert.equal(contar(sqlite, "tenants", "antigo"), 1);
  assert.equal(contar(sqlite, "tenants", "default"), 0);
});

test("limite: 30 PINs errados em paralelo não passam de 5 conferências", async () => {
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246800" }, COM_SUPORTE)).status, 200);
  const respostas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(100000 + i) }, { "cf-connecting-ip": `203.0.113.${100 + i}` })));
  const conferidas = respostas.filter((r) => r.status !== 429);
  assert.ok(conferidas.length <= 5, `${conferidas.length} tentativas passaram`);
  assert.ok(respostas.every((r) => r.status === 401 || r.status === 429));
});

test("google: e-mail que já tem conta com senha não entra pelo Google nem é ligado", async (t) => {
  const original = globalThis.fetch;
  const CLIENTE = "cliente.apps.googleusercontent.com";
  globalThis.fetch = (async (url: string | URL) => {
    const token = new URL(String(url)).searchParams.get("id_token") ?? "";
    const [sub, email] = token.split("|");
    return new Response(JSON.stringify({
      aud: CLIENTE, iss: "accounts.google.com", email_verified: "true",
      exp: String(Math.floor(Date.now() / 1000) + 600), email, sub, name: "Dona",
    }), { status: 200 });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: CLIENTE });
  // Alguém cadastrou o e-mail da vítima antes, com senha.
  const plantada = await criarPetshop(req, "Pet Shop Plantado");
  const entra = await req("POST", "/api/auth/google", { id_token: `sub-vitima|${plantada.email}` });
  assert.equal(entra.status, 409, JSON.stringify(entra.body));
  assert.equal(entra.body.token, undefined);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = ?").get(plantada.email) as { google_sub: string };
  assert.equal(conta.google_sub, "", "o Google foi ligado à conta com senha");
  // Conta nova pelo Google: cria e, na volta, entra pelo sub.
  const nova = await req("POST", "/api/auth/google", { id_token: "sub-nova|nova@gmail.com", nome_petshop: "Pet Google" }, { "cf-connecting-ip": "198.51.100.210" });
  assert.equal(nova.status, 201, JSON.stringify(nova.body));
  const volta = await req("POST", "/api/auth/google", { id_token: "sub-nova|nova@gmail.com" });
  assert.equal(volta.status, 200);
  assert.equal(volta.body.tenant, nova.body.tenant);
  // Outro Google com o mesmo e-mail (sub diferente) não entra.
  assert.equal((await req("POST", "/api/auth/google", { id_token: "sub-outro|nova@gmail.com" })).status, 409);
});

test("endereço: dois pedidos ao mesmo tempo para o mesmo slug: um ganha, o outro não apaga nada", async () => {
  const { req, sqlite } = setup();
  const a = await criarPetshop(req, "Pet Shop Corrida A");
  const b = await criarPetshop(req, "Pet Shop Corrida B");
  const [ra, rb] = await Promise.all([
    req("POST", "/api/auth/slug", { slug: "disputado" }, a.auth),
    req("POST", "/api/auth/slug", { slug: "disputado" }, b.auth),
  ]);
  const ganhou = [ra, rb].filter((r) => r.status === 200);
  assert.equal(ganhou.length, 1, JSON.stringify([ra.body, rb.body]));
  assert.equal([ra, rb].filter((r) => r.status === 409).length, 1);
  assert.equal(contar(sqlite, "owner_auth", "disputado"), 1);
  assert.equal(contar(sqlite, "configuracoes", "disputado"), 1);
  const perdeu = ra.status === 200 ? b : a;
  assert.equal(contar(sqlite, "owner_auth", perdeu.tenant), 1, "o pet shop que perdeu ficou sem acesso");
  assert.ok(contar(sqlite, "profissionais", perdeu.tenant) > 0);
});
