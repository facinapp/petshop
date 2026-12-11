/**
 * Suporte facin — ativação MANUAL do plano de um pet shop.
 *
 * Sem gateway, sem Pix automático e sem webhook: o time do facin confirma
 * o pagamento por fora e registra aqui. Só responde com o header
 * `x-facin-suporte` igual ao segredo FACIN_SUPORTE_TOKEN; sem o segredo
 * configurado a rota não existe (404).
 */
import { Hono } from "hono";
import { definirPlano, estadoDoPlano, type Plano } from "../lib/plano.ts";

export const suporteRoutes = new Hono();

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function mesmoSegredo(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

suporteRoutes.post("/api/suporte/plano", async (c) => {
  const segredo = String((c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN ?? "");
  if (!segredo) return c.json({ error: "Não encontrado." }, 404);
  if (!mesmoSegredo(c.req.header("x-facin-suporte") ?? "", segredo)) {
    return c.json({ error: "Acesso do suporte negado." }, 401);
  }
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
