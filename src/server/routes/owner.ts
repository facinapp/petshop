/**
 * Rotas do dono — painel, PIN, agendamentos, pets, tutores, vacinas,
 * pacotes, assinaturas, produtos e caixa.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa
 * pela guarda do index.ts e exige o token do dono do próprio tenant.
 * O login por PIN tem limite de tentativas por tenant e por IP.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import {
  requireOwner, requireOwnerStrict, setupOwnerPin, loginOwnerPin, ownerHasPin, trocarPinDoDono, temPinParaConferir,
} from "../lib/auth.ts";
import {
  LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { guardaSuporte } from "./suporte.ts";
import { createBooking, cancelBooking, aplicarCredito } from "../lib/create-booking.ts";
import {
  getBooking, listBookingsForDate, listBookingsForPet, caixaDoDia, resumoDoDia,
  canTransition, calcularComissao,
} from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, cancelarFilaPendente } from "../lib/lembretes.ts";
import { bloqueioNovoAtendimento, estadoDoPlano, recursoLiberado, registrarAtendimentoConcluido } from "../lib/plano.ts";
import { PLANO_CONFIG } from "../lib/plano-config.ts";
import { ensureSeeded } from "../seed.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  const owner = await requireOwner(c);
  if (!owner) return null;
  return owner;
}

/* ---------- PIN do dono ---------- */

// Sem token, o setup só cria o primeiro PIN do piloto (`default`), e só com
// o segredo do suporte (header `x-facin-suporte`); sem ele, 404. Um pet shop
// cadastrado cria o PIN logado na conta, com a senha (`/api/owner/pin`).
ownerRoutes.post("/api/owner/setup", async (c) => {
  const body = await c.req.json().catch(() => null) as { pin?: string; pin_atual?: string; senha?: string } | null;
  const pin = String(body?.pin ?? "");
  const dono = await requireOwner(c as never);
  if (dono) return trocarPin(c, dono.tenant, pin, body);
  const tenant = tenantId(c);
  if (!c.req.header("x-facin-suporte")) {
    return c.json({ error: "Pet shop não encontrado. Para criar o seu, faça o cadastro com e-mail e senha." }, 404);
  }
  const negado = await guardaSuporte(c as never);
  if (negado) return c.json({ error: negado.error }, negado.status === 401 ? 404 : negado.status);
  const result = await setupOwnerPin(c as never, tenant, pin);
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true });
});

/**
 * Cria ou troca o PIN do dono logado: pede o PIN atual ou a senha da conta
 * (lib/auth.ts `trocarPinDoDono`), com limite de tentativas como o login.
 * Devolve um token novo: os anteriores deixam de valer.
 */
async function trocarPin(
  c: Parameters<typeof ipDoPedido>[0] & { json: (body: unknown, status?: number) => Response },
  tenant: string,
  pin: string,
  body: { pin_atual?: string; senha?: string } | null,
) {
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await trocarPinDoDono(tenant, pin, { pinAtual: body?.pin_atual, senha: body?.senha });
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
}

ownerRoutes.put("/api/owner/pin", async (c) => {
  const dono = await requireOwner(c as never);
  if (!dono) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { pin?: string; pin_atual?: string; senha?: string } | null;
  return trocarPin(c as never, dono.tenant, String(body?.pin ?? ""), body);
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  // Sem PIN para conferir (loja que não existe ou só com conta), não há o
  // que adivinhar: responde sem gravar linha de tentativa.
  if (!(await temPinParaConferir(tenant))) {
    return c.json({ error: "Nenhum PIN criado para este pet shop." }, 401);
  }
  // Conta a tentativa ANTES de conferir o PIN (numa instrução só): 30
  // pedidos em paralelo não passam de 5 conferências.
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c, tenant);
  return c.json({ tenant, hasPin });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, iss: owner.iss ?? null });
});

/* ---------- Plano e uso do mês ---------- */

ownerRoutes.get("/api/owner/plano", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const estado = await estadoDoPlano(tenantId(c));
  return c.json({ ...estado, carencia_horas: PLANO_CONFIG.carenciaHoras });
});

/* ---------- Resumo e caixa ---------- */

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  const settings = await getSettings(tenant);
  return c.json({ ...resumo, shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const caixa = await caixaDoDia(tenant, data);
  return c.json(caixa);
});

/* ---------- Agendamentos ---------- */

ownerRoutes.get("/api/owner/agendamentos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data");
  const status = c.req.query("status");
  const tutorId = Number(c.req.query("tutor_id") ?? 0);
  const petId = Number(c.req.query("pet_id") ?? 0);
  let rows;
  if (data) {
    rows = await listBookingsForDate(tenant, data);
  } else if (petId > 0) {
    rows = await listBookingsForPet(tenant, petId);
  } else if (tutorId > 0) {
    rows = await query(
      `SELECT b.*, t.name as tutor_name, t.phone as tutor_phone,
              COALESCE(p.name, '') as pet_name, COALESCE(p.porte, '') as pet_porte,
              s.name as servico_name, st.name as profissional_name
       FROM agendamentos b LEFT JOIN tutores t ON t.id = b.tutor_id AND t.tenant_id = b.tenant_id
       LEFT JOIN pets p ON p.id = b.pet_id AND p.tenant_id = b.tenant_id
       LEFT JOIN servicos s ON s.id = b.servico_id AND s.tenant_id = b.tenant_id LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? AND b.tutor_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC`,
      [tenant, tutorId],
    );
  } else {
    rows = await query(
      `SELECT b.*, t.name as tutor_name, t.phone as tutor_phone,
              COALESCE(p.name, '') as pet_name, COALESCE(p.porte, '') as pet_porte,
              s.name as servico_name, st.name as profissional_name
       FROM agendamentos b LEFT JOIN tutores t ON t.id = b.tutor_id AND t.tenant_id = b.tenant_id
       LEFT JOIN pets p ON p.id = b.pet_id AND p.tenant_id = b.tenant_id
       LEFT JOIN servicos s ON s.id = b.servico_id AND s.tenant_id = b.tenant_id LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC LIMIT 200`,
      [tenant],
    );
  }
  if (status) rows = rows.filter((r: { status: string }) => r.status === status);
  return c.json({ agendamentos: rows });
});

ownerRoutes.get("/api/owner/agendamentos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const booking = await getBooking(tenant, Number(c.req.param("id")));
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  const produtos = await query(
    `SELECT ap.*, p.name as produto_name FROM agendamento_produtos ap
     LEFT JOIN produtos p ON p.id = ap.produto_id AND p.tenant_id = ap.tenant_id WHERE ap.tenant_id = ? AND ap.agendamento_id = ?`,
    [tenant, booking.id],
  );
  return c.json({ ...booking, produtos });
});

ownerRoutes.post("/api/owner/agendamentos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string;
    pet_nome?: string; pet_especie?: string; pet_raca?: string; pet_porte?: string;
    pet_peso?: number; pet_observacoes?: string; pet_id?: number;
    servico_id?: number; profissional_id?: number; data?: string; hora?: string; observacoes?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const bloqueio = await bloqueioNovoAtendimento(tenant);
  if (bloqueio) {
    return c.json({
      error: `O plano grátis chegou a ${bloqueio.teto} atendimentos neste mês e a carência de ${PLANO_CONFIG.carenciaHoras}h acabou. Os horários já marcados seguem normais. Para marcar novos, fale com o facin e ative o plano pago.`,
      codigo: "limite_do_mes",
    }, 403);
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
      petPorte: body.pet_porte ?? "M",
      petPeso: body.pet_peso,
      petObservacoes: body.pet_observacoes ?? "",
      petId: body.pet_id,
      servicoId: Number(body.servico_id ?? 0),
      profissionalId: Number(body.profissional_id ?? 0),
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      termoAceito: true,
      origem: "painel",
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
  return c.json({ ok: true, identifier: result.identifier }, 201);
});

ownerRoutes.patch("/api/owner/agendamentos/:id/status", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { status?: string; forma_pagamento?: string } | null;
  const to = String(body?.status ?? "");
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (!canTransition(booking.status, to)) {
    return c.json({ error: `Não dá para mudar de ${booking.status} para ${to}.` }, 400);
  }
  if (to === "concluido") {
    const forma = String(body?.forma_pagamento ?? "").trim();
    if (!forma) return c.json({ error: "Informe a forma de pagamento para concluir." }, 400);
    const profissional = await get<{ comissao_percent: number }>(
      "SELECT comissao_percent FROM profissionais WHERE id = ? AND tenant_id = ?",
      [booking.profissional_id, tenant],
    );
    const comissao = calcularComissao(booking.total, profissional?.comissao_percent ?? 0);
    await run(
      "UPDATE agendamentos SET status = 'concluido', forma_pagamento = ?, comissao_valor = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [forma, comissao, id, tenant],
    );
    await cancelarFilaPendente(tenant, id);
    await registrarAtendimentoConcluido(tenant, { id, pet_id: booking.pet_id });
  } else if (to === "cancelado") {
    await cancelBooking(tenant, id);
    await cancelarFilaPendente(tenant, id);
  } else {
    await run(
      "UPDATE agendamentos SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [to, id, tenant],
    );
  }
  const updated = await getBooking(tenant, id);
  return c.json({ ok: true, booking: updated });
});

ownerRoutes.post("/api/owner/agendamentos/:id/sinal-confirmado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (booking.sinal_status !== "pendente") {
    return c.json({ error: "Este agendamento não tem sinal pendente." }, 400);
  }
  await run(
    "UPDATE agendamentos SET sinal_status = 'confirmado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return c.json({ ok: true });
});

// A agenda pública nunca gasta pacote nem assinatura (quem agenda só prova
// que sabe o telefone): o dono confere o tutor e aplica o crédito aqui.
ownerRoutes.post("/api/owner/agendamentos/:id/usar-credito", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const result = await aplicarCredito(tenant, Number(c.req.param("id")));
  if (!result.ok) return c.json({ error: result.error }, result.error === "Agendamento não encontrado." ? 404 : 400);
  const updated = await getBooking(tenant, Number(c.req.param("id")));
  return c.json({ ok: true, credito_origem: result.creditoOrigem, booking: updated });
});

ownerRoutes.post("/api/owner/agendamentos/:id/produtos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as {
    produto_id?: number; quantidade?: number; forma_pagamento?: string;
  } | null;
  const produtoId = Number(body?.produto_id ?? 0);
  const quantidade = Number(body?.quantidade ?? 1);
  const forma = String(body?.forma_pagamento ?? "").trim();
  if (!Number.isInteger(produtoId) || produtoId <= 0) return c.json({ error: "Escolha o produto." }, 400);
  if (!Number.isInteger(quantidade) || quantidade <= 0) return c.json({ error: "Quantidade inválida." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  if (!(await recursoLiberado(tenant, "venda_balcao"))) {
    return c.json({
      error: "A venda de produtos no balcão faz parte do plano pago. O cadastro e o estoque dos produtos seguem disponíveis.",
      codigo: "recurso_plano_pago",
      recurso: "venda_balcao",
    }, 403);
  }
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  const produto = await get<{ id: number; price: number; stock: number }>(
    "SELECT id, price, stock FROM produtos WHERE id = ? AND tenant_id = ?", [produtoId, tenant],
  );
  if (!produto) return c.json({ error: "Produto não encontrado." }, 404);
  if (produto.stock < quantidade) return c.json({ error: "Estoque insuficiente." }, 409);
  await run(
    "UPDATE produtos SET stock = stock - ? WHERE id = ? AND tenant_id = ?",
    [quantidade, produtoId, tenant],
  );
  await run(
    "INSERT INTO agendamento_produtos (tenant_id, agendamento_id, produto_id, quantidade, preco_unitario, forma_pagamento) VALUES (?, ?, ?, ?, ?, ?)",
    [tenant, id, produtoId, quantidade, produto.price, forma],
  );
  return c.json({ ok: true }, 201);
});

/* ---------- Cadastros ---------- */

function crud(table: string, cols: string[], required: string[], defaults: Record<string, unknown> = {}) {
  const r = new Hono();
  r.get("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    await ensureSeeded();
    const tenant = tenantId(c);
    const rows = await query(`SELECT * FROM ${table} WHERE tenant_id = ? ORDER BY id`, [tenant]);
    return c.json({ [table]: rows });
  });
  r.post("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    for (const col of required) {
      if (body[col] === undefined || body[col] === null || String(body[col]).trim() === "") {
        return c.json({ error: `Informe ${col}.` }, 400);
      }
    }
    const values = cols.map((col) => body[col] ?? defaults[col] ?? null);
    const res = await run(
      `INSERT INTO ${table} (tenant_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
      [tenant, ...values],
    );
    return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
  });
  r.put("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    const sets = cols.filter((col) => body[col] !== undefined).map((col) => `${col} = ?`);
    if (sets.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
    const values = cols.filter((col) => body[col] !== undefined).map((col) => body[col]);
    await run(
      `UPDATE ${table} SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
      [...values, Number(c.req.param("id")), tenant],
    );
    return c.json({ ok: true });
  });
  r.delete("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    await run(`DELETE FROM ${table} WHERE id = ? AND tenant_id = ?`, [Number(c.req.param("id")), tenant]);
    return c.json({ ok: true });
  });
  return r;
}

ownerRoutes.route("/api/owner/tutores", crud("tutores", ["name", "email", "phone", "nao_receber_whatsapp", "assinante", "assinatura_desde"], ["name", "phone"], { email: "", nao_receber_whatsapp: 0, assinante: 0, assinatura_desde: "" }));
ownerRoutes.route("/api/owner/profissionais", crud("profissionais", ["name", "email", "title", "color", "comissao_percent"], ["name"], { email: "", title: "", color: "#12663D", comissao_percent: 0 }));
ownerRoutes.route("/api/owner/servicos", crud("servicos", ["name", "description", "duration", "preco_p", "preco_m", "preco_g", "color", "category"], ["name"], { description: "", color: "#12663D", category: "banho", preco_p: 0, preco_m: 0, preco_g: 0 }));
ownerRoutes.route("/api/owner/produtos", crud("produtos", ["name", "brand", "category", "price", "cost", "stock"], ["name"], { brand: "", category: "", price: 0, cost: 0, stock: 0 }));
ownerRoutes.route("/api/owner/pacotes", crud("pacotes", ["nome", "banhos_inclusos", "preco", "validade_dias", "ativo"], ["nome"], { preco: 0, validade_dias: 30, ativo: 1, banhos_inclusos: 0 }));

/* ---------- Pets e vacinas ---------- */

ownerRoutes.get("/api/owner/pets", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const tutorId = Number(c.req.query("tutor_id") ?? 0);
  const rows = tutorId > 0
    ? await query(
        `SELECT p.*, t.name as tutor_name, t.phone as tutor_phone
         FROM pets p JOIN tutores t ON t.id = p.tutor_id AND t.tenant_id = p.tenant_id
         WHERE p.tenant_id = ? AND p.tutor_id = ? ORDER BY p.name`,
        [tenant, tutorId],
      )
    : await query(
        `SELECT p.*, t.name as tutor_name, t.phone as tutor_phone
         FROM pets p JOIN tutores t ON t.id = p.tutor_id AND t.tenant_id = p.tenant_id
         WHERE p.tenant_id = ? ORDER BY p.name`,
        [tenant],
      );
  return c.json({ pets: rows });
});

ownerRoutes.post("/api/owner/pets", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const tutorId = Number(body.tutor_id ?? 0);
  const name = String(body.name ?? "").trim();
  if (!tutorId) return c.json({ error: "Informe o tutor." }, 400);
  if (!name) return c.json({ error: "Informe o nome do pet." }, 400);
  const tutor = await get<{ id: number }>("SELECT id FROM tutores WHERE id = ? AND tenant_id = ?", [tutorId, tenant]);
  if (!tutor) return c.json({ error: "Tutor não encontrado." }, 404);
  const res = await run(
    "INSERT INTO pets (tenant_id, tutor_id, name, especie, raca, porte, peso, observacoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [
      tenant, tutorId, name,
      String(body.especie ?? "cao").trim() || "cao",
      String(body.raca ?? "").trim(),
      String(body.porte ?? "M").trim().toUpperCase() || "M",
      Number(body.peso ?? 0) || 0,
      String(body.observacoes ?? "").trim(),
    ],
  );
  return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
});

ownerRoutes.get("/api/owner/pets/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const pet = await get(
    `SELECT p.*, t.name as tutor_name, t.phone as tutor_phone
     FROM pets p JOIN tutores t ON t.id = p.tutor_id AND t.tenant_id = p.tenant_id
     WHERE p.id = ? AND p.tenant_id = ?`,
    [Number(c.req.param("id")), tenant],
  );
  if (!pet) return c.json({ error: "Pet não encontrado." }, 404);
  const vacinas = await query(
    "SELECT * FROM vacinas WHERE tenant_id = ? AND pet_id = ? ORDER BY proxima_dose ASC, id ASC",
    [tenant, Number(c.req.param("id"))],
  );
  const historico = await listBookingsForPet(tenant, Number(c.req.param("id")));
  return c.json({ ...pet, vacinas, historico });
});

ownerRoutes.put("/api/owner/pets/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const cols = ["name", "especie", "raca", "porte", "peso", "observacoes"] as const;
  const sets = cols.filter((col) => body[col] !== undefined).map((col) => `${col} = ?`);
  if (sets.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
  const values = cols.filter((col) => body[col] !== undefined).map((col) => body[col]);
  await run(
    `UPDATE pets SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
    [...values, Number(c.req.param("id")), tenant],
  );
  return c.json({ ok: true });
});

ownerRoutes.post("/api/owner/pets/:id/vacinas", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const petId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as {
    nome?: string; aplicada_em?: string; proxima_dose?: string;
  } | null;
  const nome = String(body?.nome ?? "").trim();
  const aplicada = String(body?.aplicada_em ?? "").trim();
  const proxima = String(body?.proxima_dose ?? "").trim();
  if (!nome) return c.json({ error: "Informe o nome da vacina." }, 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(aplicada)) return c.json({ error: "Data da aplicação inválida." }, 400);
  if (proxima && !/^\d{4}-\d{2}-\d{2}$/.test(proxima)) return c.json({ error: "Data da próxima dose inválida." }, 400);
  const pet = await get<{ id: number }>("SELECT id FROM pets WHERE id = ? AND tenant_id = ?", [petId, tenant]);
  if (!pet) return c.json({ error: "Pet não encontrado." }, 404);
  const res = await run(
    "INSERT INTO vacinas (tenant_id, pet_id, nome, aplicada_em, proxima_dose) VALUES (?, ?, ?, ?, ?)",
    [tenant, petId, nome, aplicada, proxima],
  );
  return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
});

ownerRoutes.put("/api/owner/vacinas/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const cols = ["nome", "aplicada_em", "proxima_dose"] as const;
  const sets = cols.filter((col) => body[col] !== undefined).map((col) => `${col} = ?`);
  if (sets.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
  const values = cols.filter((col) => body[col] !== undefined).map((col) => body[col]);
  await run(
    `UPDATE vacinas SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
    [...values, Number(c.req.param("id")), tenant],
  );
  return c.json({ ok: true });
});

ownerRoutes.delete("/api/owner/vacinas/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  await run("DELETE FROM vacinas WHERE id = ? AND tenant_id = ?", [Number(c.req.param("id")), tenant]);
  return c.json({ ok: true });
});

/* ---------- Pacotes e assinaturas do tutor ---------- */

ownerRoutes.post("/api/owner/tutores/:id/pacote", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const tutorId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { pacote_id?: number; forma_pagamento?: string } | null;
  const pacoteId = Number(body?.pacote_id ?? 0);
  const forma = String(body?.forma_pagamento ?? "").trim();
  if (!Number.isInteger(pacoteId) || pacoteId <= 0) return c.json({ error: "Escolha o pacote." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  const tutor = await get<{ id: number }>("SELECT id FROM tutores WHERE id = ? AND tenant_id = ?", [tutorId, tenant]);
  if (!tutor) return c.json({ error: "Tutor não encontrado." }, 404);
  const pacote = await get<{ id: number; banhos_inclusos: number; validade_dias: number }>(
    "SELECT id, banhos_inclusos, validade_dias FROM pacotes WHERE id = ? AND tenant_id = ?", [pacoteId, tenant],
  );
  if (!pacote) return c.json({ error: "Pacote não encontrado." }, 404);
  const hoje = todayISO();
  const valido = new Date(Date.now() + pacote.validade_dias * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await run(
    "INSERT INTO pacotes_tutores (tenant_id, tutor_id, pacote_id, creditos_restantes, comprado_em, valido_ate, forma_pagamento) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [tenant, tutorId, pacoteId, pacote.banhos_inclusos, hoje, valido, forma],
  );
  return c.json({ ok: true }, 201);
});

ownerRoutes.get("/api/owner/tutores/:id/pacotes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const rows = await query(
    `SELECT pa.*, p.nome as pacote_nome FROM pacotes_tutores pa
     LEFT JOIN pacotes p ON p.id = pa.pacote_id AND p.tenant_id = pa.tenant_id
     WHERE pa.tenant_id = ? AND pa.tutor_id = ? ORDER BY pa.comprado_em DESC`,
    [tenant, Number(c.req.param("id"))],
  );
  return c.json({ pacotes: rows });
});

ownerRoutes.post("/api/owner/tutores/:id/assinatura", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const tutorId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { banhos_mes?: number; preco_mensal?: number } | null;
  const banhosMes = Number(body?.banhos_mes ?? 0);
  const preco = Number(body?.preco_mensal ?? 0);
  if (!Number.isInteger(banhosMes) || banhosMes < 0) return c.json({ error: "Banhos por mês inválidos." }, 400);
  if (!(preco >= 0)) return c.json({ error: "Preço inválido." }, 400);
  const tutor = await get<{ id: number }>("SELECT id FROM tutores WHERE id = ? AND tenant_id = ?", [tutorId, tenant]);
  if (!tutor) return c.json({ error: "Tutor não encontrado." }, 404);
  await run(
    "UPDATE assinaturas SET ativa = 0 WHERE tenant_id = ? AND tutor_id = ?", [tenant, tutorId],
  );
  await run(
    "INSERT INTO assinaturas (tenant_id, tutor_id, banhos_mes, preco_mensal, inicio, ativa) VALUES (?, ?, ?, ?, ?, 1)",
    [tenant, tutorId, banhosMes, preco, todayISO()],
  );
  await run(
    "UPDATE tutores SET assinante = 1, assinatura_desde = ? WHERE id = ? AND tenant_id = ?",
    [todayISO(), tutorId, tenant],
  );
  return c.json({ ok: true }, 201);
});

ownerRoutes.get("/api/owner/tutores/:id/assinatura", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const row = await get(
    "SELECT * FROM assinaturas WHERE tenant_id = ? AND tutor_id = ? AND ativa = 1 ORDER BY inicio DESC LIMIT 1",
    [tenant, Number(c.req.param("id"))],
  );
  return c.json({ assinatura: row ?? null });
});

ownerRoutes.post("/api/owner/tutores/:id/assinatura-pagamento", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const tutorId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { mes?: string; valor?: number; forma_pagamento?: string } | null;
  const mes = String(body?.mes ?? "");
  const valor = Number(body?.valor ?? 0);
  const forma = String(body?.forma_pagamento ?? "").trim();
  if (!/^\d{4}-\d{2}$/.test(mes)) return c.json({ error: "Mês inválido (AAAA-MM)." }, 400);
  if (!(valor > 0)) return c.json({ error: "Valor inválido." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  const tutor = await get<{ id: number }>("SELECT id FROM tutores WHERE id = ? AND tenant_id = ?", [tutorId, tenant]);
  if (!tutor) return c.json({ error: "Tutor não encontrado." }, 404);
  await run(
    "INSERT INTO assinatura_pagamentos (tenant_id, tutor_id, mes, valor, forma_pagamento) VALUES (?, ?, ?, ?, ?)",
    [tenant, tutorId, mes, valor, forma],
  );
  return c.json({ ok: true }, 201);
});

ownerRoutes.post("/api/owner/tutores/:id/opt-out", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const tutorId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { nao_receber_whatsapp?: boolean } | null;
  await run(
    "UPDATE tutores SET nao_receber_whatsapp = ? WHERE id = ? AND tenant_id = ?",
    [body?.nao_receber_whatsapp ? 1 : 0, tutorId, tenant],
  );
  return c.json({ ok: true });
});
