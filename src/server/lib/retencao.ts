/**
 * Retorno e vacinas — pet sem banho há tempo, vacina vencendo ou vencida.
 *
 * Tudo manual e sem cobrança automática: o sinal é confirmado à mão pelo
 * dono, a assinatura é paga à mão e o aviso sai pela fila de WhatsApp
 * manual (wa.me).
 */
import { get, query } from "../db.ts";
import type { Settings, SinalTipo } from "./settings.ts";

/** Arredonda reais para centavos, sem erro de ponto flutuante. */
export function arredondarCentavos(valor: number): number {
  return Math.round(valor * 100) / 100;
}

/**
 * Valor do sinal para um total: fixo (R$) ou percentual do total, limitado
 * ao total. Tipo "nenhum" ou total zerado (crédito de pacote/assinatura)
 * -> 0.
 */
export function calcularSinal(tipo: SinalTipo, valorConfig: number, total: number): number {
  if (total <= 0) return 0;
  if (tipo === "fixo") return Math.min(arredondarCentavos(valorConfig), total);
  if (tipo === "percentual") return Math.min(arredondarCentavos((total * valorConfig) / 100), total);
  return 0;
}

/** Mês AAAA-MM de uma data AAAA-MM-DD. */
export function mesDe(dataISO: string): string {
  return (dataISO ?? "").slice(0, 7);
}

/** Quantos banhos concluídos o tutor já usou no mês (cortesia da assinatura). */
export async function assinaturaUsoNoMes(tenant: string, tutorId: number, mes: string): Promise<number> {
  const row = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM agendamentos
     WHERE tenant_id = ? AND tutor_id = ? AND status = 'concluido'
       AND credito_origem = 'assinatura' AND substr(scheduled_date, 1, 7) = ?`,
    [tenant, tutorId, mes],
  );
  return row?.count ?? 0;
}

export interface AssinaturaStatus {
  assinante: boolean;
  ativo: boolean;
  inclusas: number;
  usadas: number;
  restantes: number;
  /** Este agendamento entra na assinatura (valor 0) ou cobra normal? */
  cortesiaDisponivel: boolean;
}

/** O tutor tem banho da assinatura disponível neste mês? */
export async function assinaturaStatus(
  tenant: string, settings: Settings,
  tutor: { id: number; assinante: number },
  mes: string,
): Promise<AssinaturaStatus> {
  const assinante = Number(tutor.assinante) === 1;
  const ativo = settings.assinatura_ativo && settings.assinatura_banhos_mes > 0;
  const usadas = assinante && ativo ? await assinaturaUsoNoMes(tenant, tutor.id, mes) : 0;
  const restantes = ativo ? Math.max(0, settings.assinatura_banhos_mes - usadas) : 0;
  return {
    assinante,
    ativo: !!ativo,
    inclusas: settings.assinatura_banhos_mes,
    usadas,
    restantes,
    cortesiaDisponivel: assinante && !!ativo && restantes > 0,
  };
}

/** Último banho concluído de cada pet — base da lista "Hora de voltar". */
export interface RetornoRow {
  tutor_id: number;
  tutor_name: string;
  tutor_phone: string;
  pet_id: number;
  pet_name: string;
  ultima_visita: string;
  dias_sem_visita: number;
}

export async function listarRetorno(tenant: string, retornoDias: number, hojeISO: string): Promise<RetornoRow[]> {
  const rows = await query<{
    tutor_id: number; tutor_name: string; tutor_phone: string;
    pet_id: number; pet_name: string; ultima_visita: string;
  }>(
    `SELECT a.tutor_id, t.name as tutor_name, t.phone as tutor_phone,
            a.pet_id, COALESCE(p.name, '') as pet_name,
            MAX(a.scheduled_date) as ultima_visita
     FROM agendamentos a
     JOIN tutores t ON t.id = a.tutor_id AND t.tenant_id = a.tenant_id
     LEFT JOIN pets p ON p.id = a.pet_id AND p.tenant_id = a.tenant_id
     WHERE a.tenant_id = ? AND a.status = 'concluido'
       AND COALESCE(t.nao_receber_whatsapp, 0) = 0
     GROUP BY a.pet_id`,
    [tenant],
  );
  const hoje = new Date(`${hojeISO}T12:00:00`);
  const out: RetornoRow[] = [];
  for (const r of rows) {
    const ultima = new Date(`${r.ultima_visita}T12:00:00`);
    const dias = Math.floor((hoje.getTime() - ultima.getTime()) / (1000 * 60 * 60 * 24));
    if (dias < retornoDias) continue;
    const futuro = await get<{ count: number }>(
      `SELECT COUNT(*) as count FROM agendamentos
       WHERE tenant_id = ? AND pet_id = ? AND status IN ('agendado', 'confirmado')
         AND scheduled_date >= ?`,
      [tenant, r.pet_id, hojeISO],
    );
    if ((futuro?.count ?? 0) > 0) continue;
    out.push({
      tutor_id: r.tutor_id,
      tutor_name: r.tutor_name,
      tutor_phone: r.tutor_phone,
      pet_id: r.pet_id,
      pet_name: r.pet_name,
      ultima_visita: r.ultima_visita,
      dias_sem_visita: dias,
    });
  }
  return out.sort((a, b) => b.dias_sem_visita - a.dias_sem_visita);
}

export interface VacinaAlerta {
  vacina_id: number;
  pet_id: number;
  pet_name: string;
  tutor_id: number;
  tutor_name: string;
  tutor_phone: string;
  vacina_nome: string;
  aplicada_em: string;
  proxima_dose: string;
  dias_para_dose: number;
  vencida: boolean;
}

/** Vacinas com próxima dose nos próximos `diasJanela` dias, ou já vencidas. */
export async function listarVacinasAlerta(
  tenant: string, hojeISO: string, diasJanela = 30,
): Promise<VacinaAlerta[]> {
  const rows = await query<{
    id: number; pet_id: number; nome: string; aplicada_em: string; proxima_dose: string;
    pet_name: string; tutor_id: number; tutor_name: string; tutor_phone: string;
  }>(
    `SELECT v.id, v.pet_id, v.nome, v.aplicada_em, v.proxima_dose,
            p.name as pet_name, p.tutor_id, t.name as tutor_name, t.phone as tutor_phone
     FROM vacinas v
     JOIN pets p ON p.id = v.pet_id AND p.tenant_id = v.tenant_id
     JOIN tutores t ON t.id = p.tutor_id AND t.tenant_id = p.tenant_id
     WHERE v.tenant_id = ? AND v.proxima_dose != ''
       AND COALESCE(t.nao_receber_whatsapp, 0) = 0
     ORDER BY v.proxima_dose ASC`,
    [tenant],
  );
  const hoje = new Date(`${hojeISO}T12:00:00`);
  const out: VacinaAlerta[] = [];
  for (const r of rows) {
    const dose = new Date(`${r.proxima_dose}T12:00:00`);
    const dias = Math.floor((dose.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));
    if (dias > diasJanela) continue;
    out.push({
      vacina_id: r.id,
      pet_id: r.pet_id,
      pet_name: r.pet_name,
      tutor_id: r.tutor_id,
      tutor_name: r.tutor_name,
      tutor_phone: r.tutor_phone,
      vacina_nome: r.nome,
      aplicada_em: r.aplicada_em,
      proxima_dose: r.proxima_dose,
      dias_para_dose: dias,
      vencida: dias < 0,
    });
  }
  return out;
}
