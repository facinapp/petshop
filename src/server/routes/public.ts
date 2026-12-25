/**
 * Rotas públicas — agendamento de banho e tosa, sem login.
 *
 * Tudo aqui é público por natureza: serviços, profissionais, horários,
 * pacotes e o agendamento em si. O tenant vem de `?tenant=` (vitrine) ou
 * do host. Nada aqui toca dado do dono.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings, horarioDoDia, isFolga, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking } from "../lib/create-booking.ts";
import { getBookingByIdentifier, slotOcupado, listBookingsForTutor } from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, limparFilaPendente } from "../lib/lembretes.ts";
import { digitsOnly, isValidPhoneBR, isValidDateBR, isValidTimeBR, minutesToTime } from "../../shared/format.ts";
import { bloqueioNovoAtendimento, marcaFacinVisivel } from "../lib/plano.ts";
import { PLANO_CONFIG } from "../lib/plano-config.ts";
import { ensureSeeded, precoPorPorte } from "../seed.ts";

export const publicRoutes = new Hono();

/** Marca facin das páginas públicas: visível no grátis, some no pago. */
async function marcaPublica(tenant: string): Promise<{ marca_facin: boolean; marca_texto: string }> {
  const visivel = await marcaFacinVisivel(tenant);
  return { marca_facin: visivel, marca_texto: visivel ? PLANO_CONFIG.marcaFacin : "" };
}

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const tenantRow = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  return c.json({
    tenant,
    nome: shopName,
    whatsapp: settings.whatsapp || tenantRow?.whatsapp || "",
    endereco: settings.endereco,
    horarios: settings.horarios,
    pix: {
      configurado: pixDaLoja(settings, tenant, c.env as Record<string, unknown> | undefined, shopName) !== null,
    },
    ...(await marcaPublica(tenant)),
  });
});

publicRoutes.get("/api/public/servicos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query<{
    id: number; name: string; description: string; duration: number;
    preco_p: number; preco_m: number; preco_g: number; color: string; category: string;
  }>(
    "SELECT id, name, description, duration, preco_p, preco_m, preco_g, color, category FROM servicos WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  const servicos = rows.map((s) => ({
    ...s,
    price: s.preco_p,
    preco_a_partir: Math.min(s.preco_p, s.preco_m, s.preco_g),
  }));
  return c.json({ servicos });
});

publicRoutes.get("/api/public/profissionais", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, name, title, color FROM profissionais WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ profissionais: rows });
});

publicRoutes.get("/api/public/pacotes", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, nome, banhos_inclusos, preco, validade_dias FROM pacotes WHERE tenant_id = ? AND ativo = 1 ORDER BY preco",
    [tenant],
  );
  return c.json({ pacotes: rows });
});

/**
 * Horários livres de um dia, para um serviço e um profissional.
 * `profissional_id=0` = qualquer profissional: o slot vale quando algum
 * tem vaga. Cada slot traz profissionais livres (um pet por horário).
 */
publicRoutes.get("/api/public/disponibilidade", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const servicoId = Number(c.req.query("servico_id") ?? 0);
  const profissionalId = Number(c.req.query("profissional_id") ?? 0);
  const data = c.req.query("data") ?? "";
  if (!Number.isInteger(servicoId) || servicoId <= 0) return c.json({ error: "Escolha o serviço." }, 400);
  if (!isValidDateBR(data)) return c.json({ error: "Data inválida." }, 400);
  const servico = await get<{
    id: number; name: string; duration: number; preco_p: number; preco_m: number; preco_g: number;
  }>(
    "SELECT id, name, duration, preco_p, preco_m, preco_g FROM servicos WHERE id = ? AND tenant_id = ?",
    [servicoId, tenant],
  );
  if (!servico) return c.json({ error: "Serviço não encontrado." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, data);
  if (!dia) return c.json({ servico, data, horarios: [] });
  const profissionais = profissionalId > 0
    ? await query<{ id: number; name: string }>(
        "SELECT id, name FROM profissionais WHERE id = ? AND tenant_id = ?", [profissionalId, tenant],
      )
    : await query<{ id: number; name: string }>(
        "SELECT id, name FROM profissionais WHERE tenant_id = ? ORDER BY name", [tenant],
      );
  if (profissionais.length === 0) return c.json({ error: "Profissional não encontrado." }, 404);
  // Folgas e ocupação em lote — evita N+1 (um SELECT por slot × profissional).
  const profIds = profissionais.map((p) => p.id);
  const weekday = new Date(
    Number(data.slice(0, 4)), Number(data.slice(5, 7)) - 1, Number(data.slice(8, 10)), 12,
  ).getDay();
  const folgaRows = profIds.length === 0 ? [] : await query<{ profissional_id: number }>(
    `SELECT profissional_id FROM folgas_profissional
     WHERE tenant_id = ? AND dia_semana = ? AND profissional_id IN (${profIds.map(() => "?").join(",")})`,
    [tenant, weekday, ...profIds],
  );
  const folgas = new Set(folgaRows.map((r) => r.profissional_id));
  const ocupados = await query<{ profissional_id: number; start_time: string }>(
    `SELECT profissional_id, start_time FROM agendamentos
     WHERE tenant_id = ? AND scheduled_date = ?
       AND status IN ('agendado', 'confirmado', 'concluido')
       ${profIds.length ? `AND profissional_id IN (${profIds.map(() => "?").join(",")})` : ""}`,
    profIds.length ? [tenant, data, ...profIds] : [tenant, data],
  );
  const ocupadoSet = new Set(ocupados.map((r) => `${r.profissional_id}|${r.start_time}`));
  const now = new Date();
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const inicioMin = Number(dia.inicio.slice(0, 2)) * 60 + Number(dia.inicio.slice(3, 5));
  const fimMin = Number(dia.fim.slice(0, 2)) * 60 + Number(dia.fim.slice(3, 5));
  const passo = Math.max(15, settings.intervalo_min);
  const horarios: Array<{ hora: string; livres: number; profissionais: Array<{ id: number; name: string }> }> = [];
  for (let start = inicioMin; start + servico.duration <= fimMin; start += passo) {
    const hora = minutesToTime(start);
    const [y, m, d] = data.split("-").map(Number);
    const [hh, mm] = hora.split(":").map(Number);
    const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
    if (slot.getTime() - now.getTime() < antecedenciaMs) continue;
    const livres: Array<{ id: number; name: string }> = [];
    for (const prof of profissionais) {
      if (folgas.has(prof.id)) continue;
      if (!ocupadoSet.has(`${prof.id}|${hora}`)) livres.push(prof);
    }
    if (livres.length > 0) horarios.push({ hora, livres: livres.length, profissionais: livres });
  }
  return c.json({ servico, data, horarios });
});

publicRoutes.post("/api/public/agendamentos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string;
    pet_nome?: string; pet_especie?: string; pet_raca?: string; pet_porte?: string;
    pet_peso?: number; pet_observacoes?: string; pet_id?: number;
    servico_id?: number; profissional_id?: number; data?: string; hora?: string;
    observacoes?: string; termo_aceito?: boolean;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  if (await bloqueioNovoAtendimento(tenant)) {
    return c.json({
      error: "A agenda online deste pet shop está cheia neste mês. Fale com a loja pelo WhatsApp para marcar o banho.",
      codigo: "limite_do_mes",
    }, 403);
  }
  let profissionalId = Number(body.profissional_id ?? 0);
  if (profissionalId === 0) {
    const servico = await get<{ id: number }>(
      "SELECT id FROM servicos WHERE id = ? AND tenant_id = ?", [Number(body.servico_id ?? 0), tenant],
    );
    if (!servico) return c.json({ error: "Escolha o serviço." }, 400);
    const profissionais = await query<{ id: number }>(
      "SELECT id FROM profissionais WHERE tenant_id = ? ORDER BY id", [tenant],
    );
    let escolhido = 0;
    for (const prof of profissionais) {
      if (await isFolga(tenant, prof.id, String(body.data ?? ""))) continue;
      if (!(await slotOcupado(tenant, prof.id, String(body.data ?? ""), String(body.hora ?? "")))) {
        escolhido = prof.id;
        break;
      }
    }
    if (!escolhido) return c.json({ error: "Sem vaga neste horário." }, 409);
    profissionalId = escolhido;
  }
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      petNome: body.pet_nome ?? "",
      petEspecie: body.pet_especie ?? "cao",
      petRaca: body.pet_raca ?? "",
      petPorte: body.pet_porte ?? "",
      petPeso: body.pet_peso,
      petObservacoes: body.pet_observacoes ?? "",
      petId: body.pet_id,
      servicoId: Number(body.servico_id ?? 0),
      profissionalId,
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      termoAceito: body.termo_aceito === true,
      origem: "agendamento_publico",
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) {
    const status = result.error === "Sem vaga neste horário." ? 409 : 400;
    return c.json({ error: result.error }, status);
  }
  const settings = await getSettings(tenant);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  const booking = await getBookingByIdentifier(tenant, result.identifier!);
  return c.json({
    ok: true,
    identifier: result.identifier,
    credito_origem: result.creditoOrigem,
    total: result.total,
    sinal_valor: result.sinalValor,
    sinal_pix: result.sinalPix ?? "",
    pix_payload: result.pixPayload ?? "",
    booking,
    ...(await marcaPublica(tenant)),
  }, 201);
});

publicRoutes.get("/api/public/meus-agendamentos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const telefone = digitsOnly(c.req.query("telefone") ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const tutor = await get<{ id: number }>(
    "SELECT id FROM tutores WHERE tenant_id = ? AND phone = ?", [tenant, telefone],
  );
  if (!tutor) return c.json({ agendamentos: [] });
  // Rota aberta: quem sabe o telefone vê só o necessário para remarcar ou
  // cancelar. Nada de observações do pet, valores, Pix, nome ou telefone.
  const rows = await listBookingsForTutor(tenant, tutor.id);
  return c.json({
    agendamentos: rows.map((r) => ({
      identifier: r.identifier,
      scheduled_date: r.scheduled_date,
      start_time: r.start_time,
      end_time: r.end_time,
      status: r.status,
      servico_name: r.servico_name ?? "",
      profissional_name: r.profissional_name ?? "",
    })),
  });
});

publicRoutes.post("/api/public/agendamentos/:id/cancelar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const identifier = c.req.param("id");
  const body = await c.req.json().catch(() => null) as { telefone?: string } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const booking = await getBookingByIdentifier(tenant, identifier);
  if (!booking || booking.tutor_phone !== telefone) {
    return c.json({ error: "Agendamento não encontrado." }, 404);
  }
  if (booking.status === "concluido" || booking.status === "cancelado") {
    return c.json({ error: "Este agendamento não pode ser cancelado." }, 400);
  }
  await cancelBooking(tenant, booking.id);
  return c.json({ ok: true });
});

publicRoutes.post("/api/public/agendamentos/:id/remarcar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const identifier = c.req.param("id");
  const body = await c.req.json().catch(() => null) as {
    telefone?: string; data?: string; hora?: string; profissional_id?: number;
  } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  if (!isValidDateBR(String(body?.data ?? ""))) return c.json({ error: "Data inválida." }, 400);
  const booking = await getBookingByIdentifier(tenant, identifier);
  if (!booking || booking.tutor_phone !== telefone) {
    return c.json({ error: "Agendamento não encontrado." }, 404);
  }
  if (booking.status === "concluido" || booking.status === "cancelado") {
    return c.json({ error: "Este agendamento não pode ser remarcado." }, 400);
  }
  const profissionalId = Number(body?.profissional_id ?? booking.profissional_id);
  // O profissional do corpo tem de ser deste pet shop.
  const profissional = await get<{ id: number }>(
    "SELECT id FROM profissionais WHERE id = ? AND tenant_id = ?", [profissionalId, tenant],
  );
  if (!profissional) return c.json({ error: "Profissional não encontrado." }, 400);
  const hora = String(body?.hora ?? "");
  if (!isValidTimeBR(hora)) return c.json({ error: "Hora inválida." }, 400);
  const servico = await get<{ duration: number }>(
    "SELECT duration FROM servicos WHERE id = ? AND tenant_id = ?", [booking.servico_id, tenant],
  );
  if (!servico) return c.json({ error: "Serviço não encontrado." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, String(body!.data));
  if (!dia) return c.json({ error: "O pet shop não abre neste dia." }, 400);
  if (hora < dia.inicio || hora >= dia.fim) return c.json({ error: "Horário fora do funcionamento." }, 400);
  const fimHora = minutesToTime(Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5)) + servico.duration);
  if (fimHora > dia.fim) return c.json({ error: "O atendimento termina depois do fechamento." }, 400);
  if (await isFolga(tenant, profissionalId, String(body!.data))) {
    return c.json({ error: "O profissional não atende neste dia." }, 400);
  }
  const mesmoSlot =
    booking.profissional_id === profissionalId
    && booking.scheduled_date === String(body!.data)
    && booking.start_time === hora;
  if (!mesmoSlot && await slotOcupado(tenant, profissionalId, String(body!.data), hora)) {
    return c.json({ error: "Sem vaga neste horário." }, 409);
  }
  await run(
    "UPDATE agendamentos SET scheduled_date = ?, start_time = ?, end_time = ?, profissional_id = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [String(body!.data), hora, fimHora, profissionalId, booking.id, tenant],
  );
  await limparFilaPendente(tenant, booking.id);
  const apt = await carregarAgendamentoFila(tenant, booking.id);
  if (apt) await gerarFilaParaAgendamento(tenant, await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined), apt, settings.lembrete_janelas);
  const updated = await getBookingByIdentifier(tenant, identifier);
  return c.json({ ok: true, booking: updated });
});

publicRoutes.get("/api/public/auth-config", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({
    tenant,
    google: true,
    emailSenha: true,
    pin: true,
    shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined),
  });
});

publicRoutes.get("/api/public/tenant", async (c) => {
  const tenant = tenantId(c);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return c.json({ tenant, nome: row?.nome ?? "", whatsapp: row?.whatsapp ?? "" });
});

export { precoPorPorte };
