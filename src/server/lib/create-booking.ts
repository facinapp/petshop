/**
 * Criação de agendamento — a regra de negócio central do pet shop.
 *
 * Valida: nome do tutor, telefone com DDD, pet (nome e porte), serviço,
 * profissional, data e hora, termo aceito. Resolve o tutor pelo telefone
 * (cria quando não existe) e o pet (cria ou reutiliza pelo nome). Verifica
 * capacidade do slot: cheio -> lista de espera. Resolve o pagamento nesta
 * ordem: crédito de pacote válido -> assinatura ativa com banhos no mês ->
 * avulso (preço do serviço pelo porte). Sinal via Pix conforme as
 * configurações (sem FACIN_PIX_CHAVE, o agendamento segue com
 * sinal_status=isento).
 */
import { get, query, run } from "../db.ts";
import { digitsOnly, isValidDateBR, isValidTimeBR, isValidPhoneBR, minutesToTime } from "../../shared/format.ts";
import { nextBookingIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, isFolga, type Settings } from "./settings.ts";
import { vagasOcupadas } from "./bookings.ts";
import { calcularSinal, mesDe } from "./retencao.ts";
import { buildPixPayload } from "./pix.ts";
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
}

export interface CreateBookingResult {
  ok: boolean;
  error?: string;
  bookingId?: number;
  identifier?: string;
  tutorId?: number;
  petId?: number;
  listaEspera?: boolean;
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
  capacidade: number;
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
async function pacoteComCredito(tenant: string, tutorId: number, hojeISO: string): Promise<{ id: number; creditos_restantes: number } | null> {
  const rows = await query<{ id: number; creditos_restantes: number }>(
    `SELECT id, creditos_restantes FROM pacotes_tutores
     WHERE tenant_id = ? AND tutor_id = ? AND creditos_restantes > 0 AND valido_ate >= ?
     ORDER BY comprado_em ASC, id ASC LIMIT 1`,
    [tenant, tutorId, hojeISO],
  );
  return rows[0] ?? null;
}

/** Assinatura ativa do tutor com banhos restantes no mês. */
async function assinaturaComBanhos(tenant: string, tutorId: number, mes: string): Promise<{ id: number; banhos_mes: number } | null> {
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
    "SELECT id, name, duration, preco_p, preco_m, preco_g, capacidade FROM servicos WHERE id = ? AND tenant_id = ?",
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
  } else if (tutor.name !== nome) {
    await run("UPDATE tutores SET name = ? WHERE id = ? AND tenant_id = ?", [nome, tutor.id, tenant]);
  }

  let petId = Number(input.petId ?? 0);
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
    if (existente) {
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

  const ocupadas = await vagasOcupadas(tenant, servico.id, profissional.id, input.data, input.hora);
  const listaEspera = ocupadas >= servico.capacidade;

  const hojeISO = now.toISOString().slice(0, 10);
  const mes = mesDe(input.data);
  let creditoOrigem = "avulso";
  let total = precoPorPorte(servico, porte);
  let pacoteUsado: { id: number; creditos_restantes: number } | null = null;
  if (!listaEspera) {
    pacoteUsado = await pacoteComCredito(tenant, tutor.id, hojeISO);
    if (pacoteUsado) {
      creditoOrigem = "pacote";
      total = 0;
    } else {
      const assinatura = await assinaturaComBanhos(tenant, tutor.id, mes);
      if (assinatura) {
        creditoOrigem = "assinatura";
        total = 0;
      }
    }
  }

  const sinalValor = total > 0 ? calcularSinal(settings.sinal_tipo, settings.sinal_valor, total) : 0;
  const pixChave = typeof env.FACIN_PIX_CHAVE === "string" ? env.FACIN_PIX_CHAVE : "";
  const pixNome = typeof env.FACIN_PIX_NOME === "string" ? env.FACIN_PIX_NOME : "";
  const pixCidade = typeof env.FACIN_PIX_CIDADE === "string" ? env.FACIN_PIX_CIDADE : "";
  let sinalPix = "";
  let pixPayload = "";
  if (sinalValor > 0 && pixChave && pixNome && pixCidade) {
    pixPayload = buildPixPayload({ chave: pixChave, nome: pixNome, cidade: pixCidade, valor: sinalValor });
    sinalPix = pixPayload;
  }
  const sinalStatus = sinalValor <= 0 ? "isento" : pixPayload ? "pendente" : "isento";

  const identifier = await nextBookingIdentifier();
  const status = listaEspera ? "lista_espera" : "agendado";
  const res = await run(
    `INSERT INTO agendamentos (tenant_id, identifier, tutor_id, pet_id, servico_id, profissional_id, scheduled_date, start_time, end_time, status, origem, observacoes, termo_aceito, total, credito_origem, sinal_valor, sinal_status, sinal_pix)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
    [tenant, identifier, tutor.id, petId, servico.id, profissional.id, input.data, input.hora, fimHora, status,
     input.origem ?? "agendamento_publico", (input.observacoes ?? "").trim(), total, creditoOrigem,
     sinalValor, sinalStatus, sinalPix],
  );
  const bookingId = Number(res.lastInsertRowid);
  if (pacoteUsado) {
    await run(
      "UPDATE pacotes_tutores SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ?",
      [pacoteUsado.id, tenant],
    );
  }
  return {
    ok: true,
    bookingId,
    identifier,
    tutorId: tutor.id,
    petId,
    listaEspera,
    creditoOrigem,
    total,
    sinalValor,
    sinalPix,
    pixPayload,
  };
}

/** Cancela um agendamento e devolve o crédito (pacote ou assinatura). */
export async function cancelBooking(tenant: string, bookingId: number): Promise<boolean> {
  const booking = await get<{ id: number; status: string; credito_origem: string; tutor_id: number; servico_id: number; profissional_id: number; scheduled_date: string; start_time: string }>(
    "SELECT id, status, credito_origem, tutor_id, servico_id, profissional_id, scheduled_date, start_time FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking || booking.status === "concluido" || booking.status === "cancelado") return false;
  await run(
    "UPDATE agendamentos SET status = 'cancelado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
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
