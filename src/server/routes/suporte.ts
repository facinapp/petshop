/**
 * Suporte facin: ativação MANUAL do plano de um pet shop.
 *
 * Sem gateway, sem Pix automático e sem webhook: o time do facin confirma
 * o pagamento por fora e registra aqui. Só responde com o header
 * `x-facin-suporte` igual ao segredo FACIN_SUPORTE_TOKEN; sem o segredo
 * configurado a rota não existe (404).
 *
 * `/api/suporte/acesso` cria ou troca o PIN de um pet shop (o piloto, ou
 * quem ficou sem entrar) e derruba os tokens antigos dele.
 */
import { Hono } from "hono";
import { definirPlano, estadoDoPlano, type Plano } from "../lib/plano.ts";
import { definirAcessoPeloSuporte, suporteConfere } from "../lib/auth.ts";
import { lojaExiste } from "../lib/endereco.ts";
import { LIMITE_CONTA, ipDoPedido, limparTentativas, mensagemBloqueio, tentar } from "../core/limite.ts";

export const suporteRoutes = new Hono();

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/**
 * Guarda do suporte: sem o segredo no Worker, 404; com segredo errado, 401.
 * Cada tentativa conta por IP (5 em 15 min), antes de conferir: chutar o
 * segredo não tem rajada. O acerto zera a contagem.
 */
export async function guardaSuporte(c: Parameters<typeof suporteConfere>[0] & Parameters<typeof ipDoPedido>[0]): Promise<{ status: 401 | 404 | 429; error: string } | null> {
  if (!String(c.env?.FACIN_SUPORTE_TOKEN ?? "")) return { status: 404, error: "Não encontrado." };
  const espera = await tentar([[`suporte:${ipDoPedido(c)}`, LIMITE_CONTA]]);
  if (espera > 0) return { status: 429, error: mensagemBloqueio(espera) };
  if (!suporteConfere(c)) return { status: 401, error: "Acesso do suporte negado." };
  await limparTentativas(`suporte:${ipDoPedido(c)}`);
  return null;
}

suporteRoutes.post("/api/suporte/plano", async (c) => {
  const negado = await guardaSuporte(c as never);
  if (negado) return c.json({ error: negado.error }, negado.status);
  const body = await c.req.json().catch(() => null) as {
    tenant?: string; plano?: string; observacao?: string;
    usuarios_extras?: number; unidades_extras?: number;
  } | null;
  const tenant = String(body?.tenant ?? "");
  const plano = String(body?.plano ?? "");
  if (!TENANT_RE.test(tenant)) return c.json({ error: "Informe o pet shop (tenant)." }, 400);
  if (plano !== "gratis" && plano !== "pago") return c.json({ error: "Plano deve ser gratis ou pago." }, 400);
  await definirPlano(tenant, {
    plano: plano as Plano,
    observacao: body?.observacao,
    usuarios_extras: body?.usuarios_extras,
    unidades_extras: body?.unidades_extras,
  });
  return c.json({ ok: true, tenant, ...(await estadoDoPlano(tenant)) });
});

/**
 * Cria ou troca o PIN do dono de um pet shop (o piloto `default`, ou um pet
 * shop que ficou sem entrar: sem PIN e sem conta). Troca também o
 * `jwt_secret`: todo token antigo do pet shop deixa de valer.
 */
suporteRoutes.post("/api/suporte/acesso", async (c) => {
  const negado = await guardaSuporte(c as never);
  if (negado) return c.json({ error: negado.error }, negado.status);
  const body = await c.req.json().catch(() => null) as { tenant?: string; pin?: string } | null;
  const tenant = String(body?.tenant ?? "");
  if (!TENANT_RE.test(tenant) || !(await lojaExiste(tenant))) return c.json({ error: "Pet shop não encontrado." }, 404);
  const result = await definirAcessoPeloSuporte(tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true, tenant });
});
