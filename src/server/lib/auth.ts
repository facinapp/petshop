/**
 * Auth do dono — token por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele e, quando o dono usa PIN, o hash do PIN (PBKDF2, core/cripto.ts).
 * Contas de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401, mesmo que o pet shop ainda não tenha PIN. Também não
 * existe mais Cloudflare Access nem PIN/segredo global por variável de
 * ambiente (FACIN_OWNER_PIN/FACIN_JWT_SECRET): um PIN do Worker valeria para
 * todos os pet shops, e o Access aceitava o tenant de qualquer header.
 *
 * O token só vale se foi assinado com o `jwt_secret` do tenant e traz esse
 * tenant no claim.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret } from "../core/cripto.ts";
import { DEFAULT_TENANT } from "./tenancy.ts";

/**
 * Lê o claim `tenant` do token SEM verificar a assinatura: serve só para
 * escolher qual segredo conferir. A verificação de verdade é a do
 * `verifyOwnerToken` logo depois.
 */
function tenantDoToken(token: string): string | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)))) as { tenant?: unknown };
    return typeof data.tenant === "string" ? data.tenant : null;
  } catch {
    return null;
  }
}

export interface OwnerClaims {
  tenant: string;
  iss?: string;
}

export { isValidPin, isValidPinNovo };

const ERRO_PIN_NOVO = "PIN inválido. Use de 6 a 8 dígitos.";

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/**
 * Garante a linha `owner_auth` do tenant com um jwt_secret estável.
 * pin_hash vazio = conta sem PIN de painel (login por e-mail/senha ok).
 * Idempotente: se a linha já existe, devolve o segredo atual. Só é chamada
 * por quem já provou ser o dono (cadastro, login da conta, Google).
 */
export async function ensureOwnerAuth(tenant: string): Promise<string> {
  const existing = await getOwnerAuth(tenant);
  if (existing?.jwt_secret) return existing.jwt_secret;
  const secret = generateJwtSecret();
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, secret],
  );
  const row = await getOwnerAuth(tenant);
  return row?.jwt_secret ?? secret;
}

/** Segredo que assina o token da conta ou do PIN: sempre o do próprio tenant. */
export async function ownerJwtSecret(_c: unknown, tenant: string): Promise<string> {
  return ensureOwnerAuth(tenant);
}

/** O tenant já tem PIN? Uma linha de owner_auth com pin_hash vazio (conta
 * de e-mail/Google) NÃO conta como PIN. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/** Tenant explícito na URL (?tenant=) ou no header x-facin-tenant. */
function explicitRequestTenant(c: {
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
}): string | null {
  try {
    const fromQuery = c.req?.query?.("tenant");
    if (typeof fromQuery === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(fromQuery)) return fromQuery;
  } catch { /* sem query */ }
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(fromHeader)) return fromHeader;
  return null;
}

/**
 * Segredo do suporte (`FACIN_SUPORTE_TOKEN`) no header `x-facin-suporte`,
 * comparado em tempo constante. Sem o segredo no Worker, nunca confere.
 */
export function suporteConfere(c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } }): boolean {
  const segredo = String(c.env?.FACIN_SUPORTE_TOKEN ?? "");
  const enviado = c.req?.header?.("x-facin-suporte") ?? "";
  if (!segredo || !enviado) return false;
  const a = new TextEncoder().encode(enviado);
  const b = new TextEncoder().encode(segredo);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * Primeiro PIN do tenant piloto (`default`): só com o segredo do suporte
 * (`suporteConfere`) e só enquanto o piloto não tem PIN. Antes, numa
 * instalação sem nenhuma linha em `owner_auth`, o primeiro visitante criava
 * o PIN do piloto. Pet shops de verdade nascem no cadastro já com a linha
 * criada e criam o PIN logados (`trocarPinDoDono`).
 * `status` 404 quando o pedido não pode criar PIN por aqui, 409 quando o
 * piloto já tem PIN, 400 quando o PIN é inválido.
 */
export async function setupOwnerPin(
  c: Parameters<typeof suporteConfere>[0],
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  if (tenant !== DEFAULT_TENANT || !suporteConfere(c)) {
    return { ok: false, status: 404, error: "Pet shop não encontrado. Para criar o seu, faça o cadastro com e-mail e senha." };
  }
  if (await ownerHasPin(c, tenant)) return { ok: false, status: 409, error: "PIN já criado para este pet shop — entre com o PIN." };
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  await definirAcessoPeloSuporte(tenant, pin);
  return { ok: true };
}

/**
 * O suporte cria ou troca o PIN de um pet shop (o piloto, ou quem ficou sem
 * entrar). Troca também o `jwt_secret`: todo token emitido antes para este
 * pet shop deixa de valer.
 */
export async function definirAcessoPeloSuporte(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400; error?: string }> {
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, jwt_secret = excluded.jwt_secret, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  return { ok: true };
}

/**
 * Cria ou troca o PIN do dono já logado. Só o token não basta (ele pode ter
 * vazado, ou ter saído de um PIN plantado pelas falhas antigas):
 *  - já existe PIN: pede o PIN atual ou a senha da conta;
 *  - ainda não há PIN e a conta tem senha: pede a senha;
 *  - conta só do Google, sem PIN: o token basta (não há o que conferir).
 * O PIN novo tem de 6 a 8 dígitos. Troca também o `jwt_secret` (todo token
 * anterior deixa de valer) e devolve um token novo para quem trocou.
 */
export async function trocarPinDoDono(
  tenant: string,
  pinNovo: string,
  comprovante: { pinAtual?: string; senha?: string },
): Promise<{ ok: boolean; status?: 400 | 401; error?: string; token?: string }> {
  if (!isValidPinNovo(pinNovo)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  const row = await getOwnerAuth(tenant);
  if (!row) return { ok: false, status: 401, error: "Login necessário." };
  const conta = await get<{ senha_hash: string }>(
    "SELECT senha_hash FROM tenant_contas WHERE tenant_id = ? AND senha_hash <> '' LIMIT 1", [tenant],
  ).catch(() => null);
  if (row.pin_hash || conta) {
    const pinAtual = String(comprovante.pinAtual ?? "");
    const senha = String(comprovante.senha ?? "");
    let confere = false;
    if (row.pin_hash && pinAtual && isValidPin(pinAtual)) confere = await verifyPin(pinAtual, row.pin_hash);
    if (!confere && senha && conta) confere = await verifyPin(senha, conta.senha_hash);
    if (!confere) {
      return {
        ok: false, status: 401,
        error: row.pin_hash ? "Informe o PIN atual ou a senha da conta." : "Informe a senha da conta para criar o PIN.",
      };
    }
  }
  const segredo = generateJwtSecret();
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ?",
    [await hashPin(pinNovo), segredo, tenant, row.pin_hash],
  );
  // Outro pedido trocou no meio: este não vale.
  if (!res.changes) return { ok: false, status: 401, error: "O PIN mudou enquanto você trocava — entre de novo." };
  return { ok: true, token: await signOwnerToken(segredo, tenant, 24 * 60 * 60) };
}

/** O pet shop tem PIN para conferir? (Sem PIN, o login nem conta tentativa por loja.) */
export async function temPinParaConferir(tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return !!row?.pin_hash;
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para este pet shop." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

type ContextoDono = {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
  set?: (key: string, value: unknown) => void;
};

/**
 * Valida o Bearer do dono (conta ou PIN). O token só vale se foi assinado
 * com o `jwt_secret` do tenant do claim; com tenant explícito no pedido
 * (header/query), o claim tem de ser igual a ele. Sem tenant explícito, o
 * pedido passa a ser do tenant do token.
 */
async function verifyOwnerBearer(c: ContextoDono): Promise<OwnerClaims | null> {
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const tenant = tenantDoToken(token);
  if (!tenant) return null;
  const explicit = explicitRequestTenant(c);
  if (explicit && explicit !== tenant) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  try { c.set?.("tenantId", tenant); } catch { /* contexto sem Variables */ }
  return { tenant, iss: "facin" };
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Não há modo aberto: sem token válido do próprio tenant, null, mesmo que
 * o pet shop ainda não tenha PIN.
 */
export async function verifyOwner(c: ContextoDono): Promise<OwnerClaims | null> {
  return verifyOwnerBearer(c);
}

/** Guarda de rota do dono: sem login válido, null (a rota responde 401). */
export async function requireOwner(c: ContextoDono): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(c: ContextoDono): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}
