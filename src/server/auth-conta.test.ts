/**
 * Correção 1 — token da conta valida na guarda do dono.
 * (a) cadastro -> token acessa rota do dono com 200
 * (b) login -> idem
 * (c) token do tenant A não acessa dados do tenant B
 * (d) suíte existente cobre o restante (rodada em npm test)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

function setup() {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(headers ?? {}) },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

const auth = (token: string, tenant?: string) => ({
  authorization: `Bearer ${token}`,
  ...(tenant ? { "x-facin-tenant": tenant } : {}),
});

test("auth conta: cadastro cria owner_auth e o token acessa rota do dono com 200", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@florpets.com",
      senha: "senha123",
      nome_petshop: "Flor Pets",
    }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  assert.ok(typeof cad.body.token === "string" && cad.body.token.split(".").length === 3);
  assert.equal(cad.body.tenant, "flor-pets");

  // Sem header de tenant: o claim do JWT define o tenant (correção do 401 pós-cadastro).
  const settings = await req("/api/settings", undefined, auth(cad.body.token));
  assert.equal(settings.res.status, 200, JSON.stringify(settings.body));
  assert.equal(settings.body.nome, "Flor Pets");

  const resumo = await req("/api/owner/resumo", undefined, auth(cad.body.token));
  assert.equal(resumo.res.status, 200, JSON.stringify(resumo.body));
  assert.equal(resumo.body.shopName, "Flor Pets");

  const me = await req("/api/owner/me", undefined, auth(cad.body.token));
  assert.equal(me.res.status, 200);
  assert.equal(me.body.tenant, "flor-pets");
});

test("auth conta: login reemite token que acessa rota do dono com 200", async () => {
  const { req } = setup();
  await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dono@banhotosa.com",
      senha: "abcdef",
      nome_petshop: "Banho e Tosa",
    }),
  });
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dono@banhotosa.com", senha: "abcdef" }),
  });
  assert.equal(login.res.status, 200, JSON.stringify(login.body));
  assert.ok(login.body.token);
  assert.equal(login.body.tenant, "banho-e-tosa");

  const settings = await req("/api/settings", undefined, auth(login.body.token));
  assert.equal(settings.res.status, 200);
  const pets = await req("/api/owner/pets", undefined, auth(login.body.token));
  assert.equal(pets.res.status, 200);
  assert.ok(Array.isArray(pets.body.pets));
});

test("auth conta: token do tenant A não acessa dados do tenant B", async () => {
  const { req } = setup();
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "a@loja.com",
      senha: "senha123",
      nome_petshop: "Loja Alfa",
    }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "b@loja.com",
      senha: "senha123",
      nome_petshop: "Loja Beta",
    }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);
  assert.notEqual(a.body.tenant, b.body.tenant);

  // Marca um serviço exclusivo em B.
  const svcB = await req("/api/owner/servicos", {
    method: "POST",
    body: JSON.stringify({
      name: "Serviço secreto Beta",
      duration: 30,
      preco_p: 10,
      preco_m: 10,
      preco_g: 10,
    }),
  }, auth(b.body.token, b.body.tenant));
  assert.equal(svcB.res.status, 201);

  // Token A com header pedindo B: o claim do JWT manda — continua em A.
  const settingsA = await req("/api/settings", undefined, auth(a.body.token, b.body.tenant));
  assert.equal(settingsA.res.status, 200);
  assert.equal(settingsA.body.nome, "Loja Alfa");

  const servicosA = await req("/api/owner/servicos", undefined, auth(a.body.token, b.body.tenant));
  assert.equal(servicosA.res.status, 200);
  assert.ok(!servicosA.body.servicos.some((s: any) => s.name === "Serviço secreto Beta"));

  const servicosB = await req("/api/owner/servicos", undefined, auth(b.body.token, b.body.tenant));
  assert.ok(servicosB.body.servicos.some((s: any) => s.name === "Serviço secreto Beta"));

  // Público: catálogo de A não inclui o serviço de B.
  const pubA = await req(`/api/public/servicos?tenant=${a.body.tenant}`);
  assert.ok(!pubA.body.servicos.some((s: any) => s.name === "Serviço secreto Beta"));
  const pubB = await req(`/api/public/servicos?tenant=${b.body.tenant}`);
  assert.ok(pubB.body.servicos.some((s: any) => s.name === "Serviço secreto Beta"));
});

test("auth conta: confirmação pública rejeita serviço de outro tenant", async () => {
  const { req } = setup();
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "pub-a@loja.com",
      senha: "senha123",
      nome_petshop: "Pub Alfa",
    }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "pub-b@loja.com",
      senha: "senha123",
      nome_petshop: "Pub Beta",
    }),
  });
  const servicosB = await req(`/api/public/servicos?tenant=${b.body.tenant}`);
  const servicoB = servicosB.body.servicos[0];
  const profsB = await req(`/api/public/profissionais?tenant=${b.body.tenant}`);
  const profB = profsB.body.profissionais[0];

  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  const data = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  // Tenta agendar no tenant A usando ids do tenant B.
  const bad = await req(`/api/public/agendamentos?tenant=${a.body.tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Tutor",
      telefone: "(81) 99999-1212",
      pet_nome: "Rex",
      pet_porte: "M",
      servico_id: servicoB.id,
      profissional_id: profB.id,
      data,
      hora: "08:00",
      termo_aceito: true,
    }),
  });
  assert.equal(bad.res.status, 400);
});

test("auth conta: disponibilidade responde em menos de 2s (sem N+1)", async () => {
  const { req } = setup();
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  const data = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const t0 = Date.now();
  const r = await req(`/api/public/disponibilidade?servico_id=1&profissional_id=0&data=${data}`);
  const elapsed = Date.now() - t0;
  assert.equal(r.res.status, 200);
  assert.ok(elapsed < 2000, `disponibilidade demorou ${elapsed}ms`);
});
