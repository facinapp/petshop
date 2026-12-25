/**
 * Auth de tenants — cadastro de pet shops, login e Google.
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta do pet shop (e-mail + senha),
 *     o tenant com slug único, o seed próprio e a linha owner_auth com
 *     jwt_secret (pin_hash vazio). Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant; cria a
 *     linha owner_auth se ainda não existir (tenants antigos).
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta só por google_sub, e só se o e-mail verificado é o da conta
 *     (id plantado pelo código antigo: 409); e-mail que já tem conta com
 *     senha e sem este Google dá 409 (entrar com a senha); conta sem senha
 *     e sem Google ligado é ligada ao Google que provou o e-mail. Cria o tenant quando é a primeira vez.
 *     Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/slug: troca o endereço do tenant uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant.
 *
 * Limites (core/limite.ts, `tentar`): a tentativa conta ANTES de conferir
 * a senha, numa instrução só, então uma rajada em paralelo não passa. Login
 * com 5 erros por e-mail ou 20 por IP em 15 min bloqueia (e o bloqueio
 * dobra a cada rodada); cadastro (e-mail ou Google) no máximo 5 por IP por
 * hora.
 *
 * Endereço em uso (lib/endereco.ts): um slug com linha em QUALQUER tabela
 * do tenant é de alguém. O cadastro escolhe outro, e a troca responde 409.
 * Nada do endereço de destino é apagado, fora a linha grátis solta de
 * `tenant_plano`. Depois da troca, o endereço antigo fica reservado para
 * sempre (`slugs_antigos`).
 *
 * O token é um JWT HMAC assinado sempre com o jwt_secret da linha
 * owner_auth do tenant. Não há caminho de segredo derivado do e-mail, nem
 * Cloudflare Access.
 */
import { Hono } from "hono";
import { batch, get, run } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug } from "../lib/tenancy.ts";
import { signOwnerToken, hashPin, verifyPin, hashLegado, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar,
  limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { ensureOwnerAuth, ownerJwtSecret, requireOwner } from "../lib/auth.ts";
import { TABELAS_DO_TENANT, slugEmUso } from "../lib/endereco.ts";
import { recursoLiberado } from "../lib/plano.ts";
import { seedTenant } from "../seed.ts";
import { getSettings, saveSettings, defaultSettings, nomeDaLoja } from "../lib/settings.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function issueToken(
  c: { env?: Record<string, unknown> },
  tenant: string,
): Promise<string> {
  const secret = await ownerJwtSecret(c, tenant);
  return signOwnerToken(secret, tenant, 24 * 60 * 60);
}

/**
 * Cria o pet shop de uma conta nova (cadastro por e-mail ou primeira
 * entrada pelo Google). Quem chama já conferiu que o e-mail não tem conta.
 * O slug vem do nome; se já está em uso em qualquer tabela, ganha um
 * sufixo (-2, -3...). Tenant, conta e owner_auth nascem numa transação só:
 * nunca fica `tenants` sem conta, e o owner_auth é sempre novo (um INSERT
 * puro, que falha se já existir), então o token nunca sai assinado com o
 * segredo de outra loja.
 */
async function criarTenantDaConta(
  email: string, nomePetshop: string, senhaHash: string, googleSub?: string,
): Promise<string> {
  let slug = slugifyTenant(nomePetshop) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `petshop-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  while (await slugEmUso(candidate)) {
    candidate = `${slug}-${n++}`;
  }
  await batch([
    { sql: "INSERT INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", params: [candidate, nomePetshop] },
    {
      sql: "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, ?, ?)",
      params: [candidate, email, nomePetshop, senhaHash, googleSub ?? ""],
    },
    { sql: "INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)", params: [candidate, generateJwtSecret()] },
  ]);
  await seedTenant(candidate);
  const settings = defaultSettings();
  settings.nome = nomePetshop;
  await saveSettings(candidate, settings);
  return candidate;
}

function nomeDoBody(body: { nome?: string; nome_estudio?: string; nome_petshop?: string } | null): string {
  return String(body?.nome_petshop ?? body?.nome_estudio ?? body?.nome ?? "").trim();
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_estudio?: string; nome_petshop?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nomePetshop = nomeDoBody(body);
  if (!EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (nomePetshop.length < 2) return c.json({ error: "Informe o nome do pet shop." }, 400);
  const dupe = await get<{ email: string }>(
    "SELECT email FROM tenant_contas WHERE email = ?", [email],
  );
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  let tenant: string;
  try {
    tenant = await criarTenantDaConta(email, nomePetshop, await hashPin(senha));
  } catch {
    // Dois cadastros ao mesmo tempo (mesmo e-mail ou mesmo endereço): a
    // transação desfez tudo, nada ficou pela metade.
    return c.json({ error: "Não consegui criar a conta agora. Tente de novo." }, 409);
  }
  const token = await issueToken(c, tenant);
  return c.json({ ok: true, token, tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  const chaveConta = `senha:${email}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  );
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  await ensureOwnerAuth(conta.tenant_id);
  const token = await issueToken(c, conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as {
    id_token?: string; nome_estudio?: string; nome_petshop?: string;
  } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // Liga só pelo google_sub. Um e-mail que já tem conta e não está ligado a
  // este Google NÃO entra nem é ligado: quem cadastrou o e-mail antes (sem
  // provar que é dono dele) continuaria com a senha e com a loja.
  const conta = await get<{ tenant_id: string; email: string }>(
    "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> '' LIMIT 1", [claims.sub],
  );
  if (conta) {
    // O código antigo gravava o google_sub de um token sem conferir: alguém
    // pode ter plantado o próprio id na conta de outra pessoa. Só entra se o
    // e-mail verificado do Google é o da conta.
    if (conta.email.trim().toLowerCase() !== claims.email.trim().toLowerCase()) {
      return c.json({ error: "Esta conta Google não é a do pet shop. Entre com e-mail e senha ou fale com o suporte." }, 409);
    }
    await ensureOwnerAuth(conta.tenant_id);
    const token = await issueToken(c, conta.tenant_id);
    return c.json({ ok: true, token, tenant: conta.tenant_id });
  }
  const porEmail = await get<{ tenant_id: string; senha_hash: string; google_sub: string }>(
    "SELECT tenant_id, senha_hash, google_sub FROM tenant_contas WHERE email = ?", [claims.email.trim().toLowerCase()],
  );
  if (porEmail) {
    // Conta sem senha e sem Google ligado (conta do Google cujo id foi zerado
    // no roteiro de produção, ou criada pelo Access antigo): o e-mail acabou
    // de ser provado pelo Google, então liga a este Google e entra. Conta
    // com senha nunca é ligada por aqui.
    if (!porEmail.senha_hash && !porEmail.google_sub) {
      const ligou = await run(
        "UPDATE tenant_contas SET google_sub = ? WHERE email = ? AND senha_hash = '' AND google_sub = ''",
        [claims.sub, claims.email.trim().toLowerCase()],
      );
      if (ligou.changes) {
        await ensureOwnerAuth(porEmail.tenant_id);
        const token = await issueToken(c, porEmail.tenant_id);
        return c.json({ ok: true, token, tenant: porEmail.tenant_id });
      }
    }
    return c.json({ error: "Este e-mail já tem conta com senha. Entre com e-mail e senha." }, 409);
  }
  // Primeira entrada pelo Google cria o pet shop: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nomePetshop = String(body?.nome_petshop ?? body?.nome_estudio ?? claims.nome ?? "").trim() || "Meu pet shop";
  let tenant: string;
  try {
    tenant = await criarTenantDaConta(claims.email.trim().toLowerCase(), nomePetshop, "", claims.sub);
  } catch {
    return c.json({ error: "Não consegui criar a conta agora. Tente de novo." }, 409);
  }
  const token = await issueToken(c, tenant);
  return c.json({ ok: true, token, tenant, created: true }, 201);
});

/**
 * Troca o endereço (slug) do pet shop. Uma vez só, e antes do plano pago:
 * depois disso o endereço já está em cartão, anúncio e na conta do
 * thelinkpays (que é o tenant_id), e quem troca é o suporte. Move TODAS as
 * tabelas do tenant, inclusive plano, uso do mês e configurações.
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const dono = await requireOwner(c as never);
  if (!dono) return c.json({ error: "Login necessário." }, 401);
  const tenant = dono.tenant;
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) return c.json({ error: "Slug inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço do pet shop." }, 400);
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  if (await recursoLiberado(tenant, "sem_marca")) {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  // Em uso = qualquer linha do slug em qualquer tabela (inclusive pet shop
  // antigo sem linha em `tenants`). Nunca apagar dados de outro: 409.
  if (await slugEmUso(slug, true)) return c.json({ error: "Este endereço já está em uso." }, 409);
  // Tudo numa transação: falha no meio desfaz tudo. A linha grátis solta de
  // `tenant_plano` do slug novo (a única que pode existir sem dono) sai
  // antes, só se o slug ainda não tem `tenants`. As outras tabelas só mudam
  // se o UPDATE de `tenants` desta troca valeu (marca única em
  // slug_trocado_em); dois pedidos disputando o slug: o segundo bate na
  // chave primária e nada dele fica gravado.
  const marca = `${new Date().toISOString()} ${generateJwtSecret().slice(0, 8)}`;
  const desta = "EXISTS (SELECT 1 FROM tenants WHERE tenant_id = ? AND slug_trocado_em = ?)";
  let resultado;
  try {
    resultado = await batch([
      {
        sql: "DELETE FROM tenant_plano WHERE tenant_id = ? AND plano <> 'pago' AND NOT EXISTS (SELECT 1 FROM tenants WHERE tenant_id = ?)",
        params: [slug, slug],
      },
      {
        sql: "UPDATE tenants SET tenant_id = ?, slug_trocado_em = ? WHERE tenant_id = ? AND slug_trocado_em = ''",
        params: [slug, marca, tenant],
      },
      ...TABELAS_DO_TENANT.map((tabela) => ({
        sql: `UPDATE ${tabela} SET tenant_id = ? WHERE tenant_id = ? AND ${desta}`,
        params: [slug, tenant, slug, marca],
      })),
      {
        sql: `UPDATE OR IGNORE tentativas_login SET chave = ? WHERE chave = ? AND ${desta}`,
        params: [`pin:${slug}`, `pin:${tenant}`, slug, marca],
      },
      // O endereço antigo fica reservado para sempre: ninguém se cadastra
      // nem troca para ele, e as rotas públicas dele dão 404.
      {
        sql: `INSERT INTO slugs_antigos (slug, tenant_id) SELECT ?, ? WHERE ${desta}`,
        params: [tenant, slug, slug, marca],
      },
    ]);
  } catch {
    return c.json({ error: "Este endereço já está em uso." }, 409);
  }
  if (resultado[1]?.changes !== 1) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 409);
  }
  const token = await issueToken(c, slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});
