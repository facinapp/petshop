/**
 * Criação de agendamento — a regra de negócio central do pet shop.
 *
 * Valida: nome do tutor, telefone com DDD, pet (nome e porte), serviço,
 * profissional, data e hora, termo aceito. Recusa o horário se o
 * profissional já tiver atendimento nesse slot (antes de gravar tutor ou
 * pet). Resolve o tutor pelo telefone (cria quando não existe) e o pet
 * (cria ou reutiliza pelo nome). Resolve o pagamento nesta ordem: crédito
 * de pacote válido -> assinatura ativa com banhos no mês -> avulso (preço
 * do serviço pelo porte).
 *
 * Agenda pública (`origem` = agendamento_publico): quem agenda prova só que
 * sabe um telefone. Então ela NUNCA muda tutor ou pet que já existem (nome,
 * espécie, raça, porte, peso, observações), não aceita `petId` e não gasta
 * pacote nem assinatura: o agendamento sai avulso e o dono aplica o
 * crédito no painel (`aplicarCredito`). Sinal via Pix
 * conforme as configurações, na chave Pix do próprio pet shop (sem chave,
 * o agendamento segue com sinal_status=isento). FACIN_PIX_* do Worker só
 * vale para o tenant piloto.
 */
import { get, query, run } from "../db.ts";
import { digitsOnly, isValidDateBR, isValidTimeBR, isValidPhoneBR, minutesToTime } from "../../shared/format.ts";
import { nextBookingIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, isFolga, pixDaLoja, nomeDaLoja, type Settings } from "./settings.ts";
import { slotOcupado } from "./bookings.ts";
import { calcularSinal, mesDe } from "./retencao.ts";
import { buildPixPayload } from "../core/pix.ts";
import { precoPorPorte } from "../seed.ts";

export type Porte = "P" | "M" | "G";

export interface CreateBookingInput {
  tenant: string;
  nome: string;
  telefone: string;
  email?: string;
  petNome: string;
  petEspecie?: string;
  petRaca?: string;
  petPorte: string;
  petPeso?: number;
  petObservacoes?: string;
  petId?: number;
  servicoId: number;
  profissionalId: number;
  data: string;
  hora: string;
  observacoes?: string;
  termoAceito: boolean;
  origem?: string;
  /**
   * Chamado depois de toda a validação e antes da primeira gravação. Devolve
   * uma mensagem para recusar (limite de tentativas da agenda pública, que
   * assim não conta erro de formulário nem "sem vaga").
   */
  antesDeGravar?: () => Promise<string | null>;
}

export interface CreateBookingResult {
  ok: boolean;
  error?: string;
  /** Recusado por `antesDeGravar` (limite de tentativas): a rota responde 429. */
  bloqueado?: boolean;
  bookingId?: number;
  identifier?: string;
  tutorId?: number;
  petId?: number;
  creditoOrigem?: string;
  total?: number;
  sinalValor?: number;
  sinalPix?: string;
  pixPayload?: string;
}

interface ServicoRow {
  id: number;
  name: string;
  duration: number;
  preco_p: number;
  preco_m: number;
  preco_g: number;
}

interface ProfissionalRow {
  id: number;
  name: string;
  comissao_percent: number;
}

export function isPastDateTime(dateISO: string, timeHHMM: string, now: Date): boolean {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = timeHHMM.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  return slot.getTime() < now.getTime();
}

export function normalizarPorte(porte: string): Porte | null {
  const p = (porte ?? "").trim().toUpperCase();
  if (p === "P" || p === "M" || p === "G") return p;
  return null;
}

/** Quantos banhos o tutor já usou da assinatura neste mês. */
async function assinaturaUsoNoMes(tenant: string, tutorId: number, mes: string): Promise<number> {
  const row = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM agendamentos
     WHERE tenant_id = ? AND tutor_id = ? AND credito_origem = 'assinatura'
       AND status IN ('agendado', 'confirmado', 'concluido') AND substr(scheduled_date, 1, 7) = ?`,
    [tenant, tutorId, mes],
  );
  return row?.count ?? 0;
}

/** Pacote válido do tutor com créditos (o mais antigo primeiro). */
export async function pacoteComCredito(tenant: string, tutorId: number, hojeISO: string): Promise<{ id: number; creditos_restantes: number } | null> {
  const rows = await query<{ id: number; creditos_restantes: number }>(
    `SELECT id, creditos_restantes FROM pacotes_tutores
     WHERE tenant_id = ? AND tutor_id = ? AND creditos_restantes > 0 AND valido_ate >= ?
     ORDER BY comprado_em ASC, id ASC LIMIT 1`,
    [tenant, tutorId, hojeISO],
  );
  return rows[0] ?? null;
}

/** Assinatura ativa do tutor com banhos restantes no mês. */
export async function assinaturaComBanhos(tenant: string, tutorId: number, mes: string): Promise<{ id: number; banhos_mes: number } | null> {
  const rows = await query<{ id: number; banhos_mes: number }>(
    `SELECT id, banhos_mes FROM assinaturas
     WHERE tenant_id = ? AND tutor_id = ? AND ativa = 1 ORDER BY inicio DESC LIMIT 1`,
    [tenant, tutorId],
  );
  const assinatura = rows[0];
  if (!assinatura) return null;
  if (assinatura.banhos_mes === 0) return assinatura;
  const usados = await assinaturaUsoNoMes(tenant, tutorId, mes);
  return usados < assinatura.banhos_mes ? assinatura : null;
}

export async function createBooking(
  input: CreateBookingInput,
  env: Record<string, unknown>,
  now: Date = new Date(),
): Promise<CreateBookingResult> {
  const tenant = input.tenant;
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  const petNome = (input.petNome ?? "").trim();
  const porte = normalizarPorte(input.petPorte);
  if (nome.length < 2) return { ok: false, error: "Informe o nome completo do tutor." };
  if (!isValidPhoneBR(telefone)) return { ok: false, error: "Informe o telefone com DDD." };
  if (petNome.length < 1) return { ok: false, error: "Informe o nome do pet." };
  if (!porte) return { ok: false, error: "Informe o porte do pet (P, M ou G)." };
  if (!input.termoAceito) return { ok: false, error: "É preciso aceitar o termo de responsabilidade." };
  if (!Number.isInteger(input.servicoId) || input.servicoId <= 0) return { ok: false, error: "Escolha o serviço." };
  if (!Number.isInteger(input.profissionalId) || input.profissionalId <= 0) return { ok: false, error: "Escolha o profissional." };
  if (!isValidDateBR(input.data)) return { ok: false, error: "Data inválida." };
  if (!isValidTimeBR(input.hora)) return { ok: false, error: "Hora inválida." };

  const servico = await get<ServicoRow>(
    "SELECT id, name, duration, preco_p, preco_m, preco_g FROM servicos WHERE id = ? AND tenant_id = ?",
    [input.servicoId, tenant],
  );
  if (!servico) return { ok: false, error: "Serviço não encontrado." };
  const profissional = await get<ProfissionalRow>(
    "SELECT id, name, comissao_percent FROM profissionais WHERE id = ? AND tenant_id = ?",
    [input.profissionalId, tenant],
  );
  if (!profissional) return { ok: false, error: "Profissional não encontrado." };

  const settings: Settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, input.data);
  if (!dia) return { ok: false, error: "O pet shop não abre neste dia." };
  if (input.hora < dia.inicio || input.hora >= dia.fim) {
    return { ok: false, error: `Horário fora do funcionamento (${dia.inicio} às ${dia.fim}).` };
  }
  const fimHora = minutesToTime(
    Number(input.hora.slice(0, 2)) * 60 + Number(input.hora.slice(3, 5)) + servico.duration,
  );
  if (fimHora > dia.fim) return { ok: false, error: "O atendimento termina depois do fechamento." };
  if (await isFolga(tenant, profissional.id, input.data)) {
    return { ok: false, error: "O profissional não atende neste dia." };
  }
  if (isPastDateTime(input.data, input.hora, now)) {
    return { ok: false, error: "Escolha um horário no futuro." };
  }
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const [y, m, d] = input.data.split("-").map(Number);
  const [hh, mm] = input.hora.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (slot.getTime() - now.getTime() < antecedenciaMs) {
    return { ok: false, error: `Agende com pelo menos ${settings.antecedencia_minima_min} min de antecedência.` };
  }

  // Antes de gravar tutor ou pet: sem vaga, nada fica gravado.
  if (await slotOcupado(tenant, profissional.id, input.data, input.hora)) {
    return { ok: false, error: "Sem vaga neste horário." };
  }

  if (input.antesDeGravar) {
    const recusa = await input.antesDeGravar();
    if (recusa) return { ok: false, error: recusa, bloqueado: true };
  }

  const publico = (input.origem ?? "agendamento_publico") === "agendamento_publico";
  let tutorJaExistia = true;
  let tutor = await get<{ id: number; name: string; assinante: number }>(
    "SELECT id, name, assinante FROM tutores WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  if (!tutor) {
    const res = await run(
      "INSERT INTO tutores (tenant_id, name, email, phone) VALUES (?, ?, ?, ?)",
      [tenant, nome, (input.email ?? "").trim(), telefone],
    );
    tutor = { id: Number(res.lastInsertRowid), name: nome, assinante: 0 };
    tutorJaExistia = false;
  } else if (!publico && tutor.name !== nome) {
    await run("UPDATE tutores SET name = ? WHERE id = ? AND tenant_id = ?", [nome, tutor.id, tenant]);
  }

  let petId = publico ? 0 : Number(input.petId ?? 0);
  if (petId > 0) {
    const pet = await get<{ id: number; tutor_id: number }>(
      "SELECT id, tutor_id FROM pets WHERE id = ? AND tenant_id = ?",
      [petId, tenant],
    );
    if (!pet || pet.tutor_id !== tutor.id) return { ok: false, error: "Pet não encontrado." };
    await run(
      "UPDATE pets SET name = ?, especie = ?, raca = ?, porte = ?, peso = ?, observacoes = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [
        petNome,
        (input.petEspecie ?? "cao").trim() || "cao",
        (input.petRaca ?? "").trim(),
        porte,
        Number(input.petPeso ?? 0) || 0,
        (input.petObservacoes ?? "").trim(),
        petId,
        tenant,
      ],
    );
  } else {
    const existente = await get<{ id: number }>(
      "SELECT id FROM pets WHERE tenant_id = ? AND tutor_id = ? AND lower(name) = lower(?) ORDER BY id ASC LIMIT 1",
      [tenant, tutor.id, petNome],
    );
    if (existente && publico) {
      // Pet já cadastrado: a agenda pública só usa o pet, sem mexer na ficha.
      petId = existente.id;
    } else if (existente) {
      petId = existente.id;
      await run(
        "UPDATE pets SET especie = ?, raca = ?, porte = ?, peso = ?, observacoes = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
        [
          (input.petEspecie ?? "cao").trim() || "cao",
          (input.petRaca ?? "").trim(),
          porte,
          Number(input.petPeso ?? 0) || 0,
          (input.petObservacoes ?? "").trim(),
          petId,
          tenant,
        ],
      );
    } else {
      // Agenda pública com o telefone de um tutor que já existe: o pet novo
      // entra na ficha dele sem as observações (quem agenda pode não ser o
      // tutor); elas ficam só neste agendamento, para o dono conferir.
      if (publico && tutorJaExistia && (input.petObservacoes ?? "").trim()) {
        const obsPet = `Observações do pet informadas na agenda online: ${(input.petObservacoes ?? "").trim()}`;
        input = { ...input, petObservacoes: "", observacoes: [(input.observacoes ?? "").trim(), obsPet].filter(Boolean).join("\n") };
      }
      const res = await run(
        "INSERT INTO pets (tenant_id, tutor_id, name, especie, raca, porte, peso, observacoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [
          tenant,
          tutor.id,
          petNome,
          (input.petEspecie ?? "cao").trim() || "cao",
          (input.petRaca ?? "").trim(),
          porte,
          Number(input.petPeso ?? 0) || 0,
          (input.petObservacoes ?? "").trim(),
        ],
      );
      petId = Number(res.lastInsertRowid);
    }
  }

  const hojeISO = now.toISOString().slice(0, 10);
  const mes = mesDe(input.data);
  let creditoOrigem = "avulso";
  let total = precoPorPorte(servico, porte);
  let pacoteUsado: { id: number; creditos_restantes: number } | null = null;
  pacoteUsado = publico ? null : await pacoteComCredito(tenant, tutor.id, hojeISO);
  if (pacoteUsado) {
    // Desconta antes de gravar, numa instrução só: dois agendamentos ao mesmo
    // tempo não gastam o mesmo último crédito.
    const desconto = await run(
      "UPDATE pacotes_tutores SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ? AND creditos_restantes > 0",
      [pacoteUsado.id, tenant],
    );
    if (!desconto.changes) pacoteUsado = null;
  }
  if (pacoteUsado) {
    creditoOrigem = "pacote";
    total = 0;
  } else if (!publico) {
    const assinatura = await assinaturaComBanhos(tenant, tutor.id, mes);
    if (assinatura) {
      creditoOrigem = "assinatura";
      total = 0;
    }
  }

  const sinalValor = total > 0 ? calcularSinal(settings.sinal_tipo, settings.sinal_valor, total) : 0;
  const pix = sinalValor > 0 ? pixDaLoja(settings, tenant, env, await nomeDaLoja(tenant, settings, env)) : null;
  let sinalPix = "";
  let pixPayload = "";
  if (pix) {
    pixPayload = buildPixPayload({ chave: pix.chave, nome: pix.nome, cidade: pix.cidade, valor: sinalValor });
    sinalPix = pixPayload;
  }
  const sinalStatus = sinalValor <= 0 ? "isento" : pixPayload ? "pendente" : "isento";

  const identifier = await nextBookingIdentifier();
  let res;
  try {
    res = await run(
      `INSERT INTO agendamentos (tenant_id, identifier, tutor_id, pet_id, servico_id, profissional_id, scheduled_date, start_time, end_time, status, origem, observacoes, termo_aceito, total, credito_origem, sinal_valor, sinal_status, sinal_pix)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'agendado', ?, ?, 1, ?, ?, ?, ?, ?)`,
      [tenant, identifier, tutor.id, petId, servico.id, profissional.id, input.data, input.hora, fimHora,
       input.origem ?? "agendamento_publico", (input.observacoes ?? "").trim(), total, creditoOrigem,
       sinalValor, sinalStatus, sinalPix],
    );
  } catch {
    // Índice único do horário (idx_agendamentos_horario): outro pedido
    // ocupou o slot entre a conferência e a gravação. Devolve o crédito.
    if (pacoteUsado) {
      await run(
        "UPDATE pacotes_tutores SET creditos_restantes = creditos_restantes + 1 WHERE id = ? AND tenant_id = ?",
        [pacoteUsado.id, tenant],
      );
    }
    return { ok: false, error: "Sem vaga neste horário." };
  }
  const bookingId = Number(res.lastInsertRowid);
  return {
    ok: true,
    bookingId,
    identifier,
    tutorId: tutor.id,
    petId,
    creditoOrigem,
    total,
    sinalValor,
    sinalPix,
    pixPayload,
  };
}

/**
 * O dono aplica o pacote ou a assinatura do tutor num agendamento avulso
 * (ex.: o que veio da agenda pública). Zera o total e o sinal pendente.
 */
export async function aplicarCredito(
  tenant: string, bookingId: number, now: Date = new Date(),
): Promise<{ ok: boolean; error?: string; creditoOrigem?: string }> {
  const booking = await get<{ id: number; status: string; credito_origem: string; tutor_id: number; scheduled_date: string; sinal_status: string }>(
    "SELECT id, status, credito_origem, tutor_id, scheduled_date, sinal_status FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking) return { ok: false, error: "Agendamento não encontrado." };
  if (booking.status !== "agendado" && booking.status !== "confirmado") {
    return { ok: false, error: "Só dá para usar o crédito num agendamento em aberto." };
  }
  if (booking.credito_origem !== "avulso") return { ok: false, error: "Este agendamento já usa pacote ou assinatura." };
  if (booking.sinal_status === "confirmado") {
    return { ok: false, error: "O sinal deste agendamento já foi pago. Acerte a diferença no caixa." };
  }
  const zerar = "total = 0, sinal_valor = 0, sinal_status = 'isento', sinal_pix = '', updated_at = datetime('now')";
  // Cada gravação confere de novo o estado (toque duplo ou dois pedidos ao
  // mesmo tempo): só um pedido passa o agendamento de avulso para crédito,
  // e o crédito descontado por quem perdeu volta para o pacote.
  const aindaAvulso = "credito_origem = 'avulso' AND status IN ('agendado', 'confirmado') AND sinal_status <> 'confirmado'";
  const ocupado = { ok: false, error: "Este agendamento já usa pacote ou assinatura." };
  const pacote = await pacoteComCredito(tenant, booking.tutor_id, now.toISOString().slice(0, 10));
  if (pacote) {
    const res = await run(
      "UPDATE pacotes_tutores SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ? AND creditos_restantes > 0",
      [pacote.id, tenant],
    );
    if (res.changes) {
      const marcado = await run(
        `UPDATE agendamentos SET credito_origem = 'pacote', ${zerar} WHERE id = ? AND tenant_id = ? AND ${aindaAvulso}`,
        [booking.id, tenant],
      );
      if (marcado.changes) return { ok: true, creditoOrigem: "pacote" };
      await run(
        "UPDATE pacotes_tutores SET creditos_restantes = creditos_restantes + 1 WHERE id = ? AND tenant_id = ?",
        [pacote.id, tenant],
      );
      return ocupado;
    }
  }
  const assinatura = await assinaturaComBanhos(tenant, booking.tutor_id, mesDe(booking.scheduled_date));
  if (assinatura) {
    const marcado = await run(
      `UPDATE agendamentos SET credito_origem = 'assinatura', ${zerar} WHERE id = ? AND tenant_id = ? AND ${aindaAvulso}`,
      [booking.id, tenant],
    );
    if (!marcado.changes) return ocupado;
    return { ok: true, creditoOrigem: "assinatura" };
  }
  return { ok: false, error: "Este tutor não tem pacote nem assinatura com banho disponível." };
}

/** Cancela um agendamento e devolve o crédito (pacote ou assinatura). */
export async function cancelBooking(tenant: string, bookingId: number): Promise<boolean> {
  const booking = await get<{ id: number; status: string; credito_origem: string; tutor_id: number; servico_id: number; profissional_id: number; scheduled_date: string; start_time: string }>(
    "SELECT id, status, credito_origem, tutor_id, servico_id, profissional_id, scheduled_date, start_time FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking || booking.status === "concluido" || booking.status === "cancelado") return false;
  // Só quem de fato tirou o agendamento de aberto devolve o crédito: dois
  // cancelamentos ao mesmo tempo não devolvem duas vezes.
  const cancelado = await run(
    "UPDATE agendamentos SET status = 'cancelado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status IN ('agendado', 'confirmado')",
    [bookingId, tenant],
  );
  if (!cancelado.changes) return false;
  if (booking.credito_origem === "pacote") {
    const pacote = await get<{ id: number }>(
      `SELECT id FROM pacotes_tutores WHERE tenant_id = ? AND tutor_id = ?
       ORDER BY comprado_em DESC, id DESC LIMIT 1`,
      [tenant, booking.tutor_id],
    );
    if (pacote) {
      await run(
        "UPDATE pacotes_tutores SET creditos_restantes = creditos_restantes + 1 WHERE id = ? AND tenant_id = ?",
        [pacote.id, tenant],
      );
    }
  }
  return true;
}
