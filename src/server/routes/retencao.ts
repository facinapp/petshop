/**
 * Retenção — rotas do dono: pet sem banho há um tempo ("Hora de voltar")
 * e vacinas vencendo/vencidas, com mensagem pronta via wa.me.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { listarRetorno, listarVacinasAlerta } from "../lib/retencao.ts";
import { recursoLiberado } from "../lib/plano.ts";
import { retornoMessage, vacinaMessage, waMeLink } from "../../shared/mensagens.ts";

export const retencaoRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

retencaoRoutes.get("/api/retencao/retorno", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const rows = await listarRetorno(tenant, settings.retorno_dias, todayISO());
  const lista = rows.map((r) => {
    const mensagem = retornoMessage({
      shopName,
      clientName: r.tutor_name,
      petName: r.pet_name,
      diasSemVisita: r.dias_sem_visita,
    });
    return { ...r, mensagem, whatsapp_link: waMeLink(r.tutor_phone, mensagem) };
  });
  return c.json({ retorno_dias: settings.retorno_dias, lista });
});

retencaoRoutes.get("/api/retencao/vacinas", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  // A carteira na ficha do pet nunca some por plano; só a lista de avisos é paga.
  if (!(await recursoLiberado(tenant, "avisos_vacina"))) {
    return c.json({ lista: [], bloqueado: true, recurso: "avisos_vacina" });
  }
  const settings = await getSettings(tenant);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const dias = Number(c.req.query("dias") ?? 30);
  const rows = await listarVacinasAlerta(tenant, todayISO(), Number.isFinite(dias) ? dias : 30);
  const lista = rows.map((r) => {
    const mensagem = vacinaMessage({
      shopName,
      clientName: r.tutor_name,
      petName: r.pet_name,
      vacinaNome: r.vacina_nome,
      proximaDose: r.proxima_dose,
      vencida: r.vencida,
    });
    return { ...r, mensagem, whatsapp_link: waMeLink(r.tutor_phone, mensagem) };
  });
  return c.json({ lista, bloqueado: false });
});
