/**
 * Plano por tenant, contador mensal de atendimentos e soft-paywall.
 *
 * - `tenant_plano`: plano (gratis | pago), ativação manual e a carência do mês.
 * - `uso_mensal`: uma linha por agendamento concluído. A chave
 *   (tenant_id, agendamento_id) torna o contador idempotente: concluir,
 *   reabrir e concluir de novo nunca conta duas vezes.
 *
 * O contador soma atendimentos por pet (cada agendamento concluído), não
 * por tutor. Teto atingido abre 72h de carência; depois dela só NOVOS
 * agendamentos são recusados. Caixa, agenda marcada, conclusão de
 * atendimento e leitura de dados nunca passam por aqui.
 */
import { get, run } from "../db.ts";
import { PLANO_CONFIG, type RecursoPago } from "./plano-config.ts";

export type Plano = "gratis" | "pago";
export type EstadoUso = "livre" | "carencia" | "bloqueado";

interface PlanoRow {
  tenant_id: string;
  plano: Plano;
  ativado_em: string;
  origem: string;
  observacao: string;
  usuarios_extras: number;
  unidades_extras: number;
  carencia_mes: string;
  carencia_inicio: string;
}

export interface EstadoPlano {
  plano: Plano;
  ativado_em: string;
  origem: string;
  mes: string;
  uso: number;
  teto: number | null;
  ilimitado: boolean;
  estado: EstadoUso;
  carencia_inicio: string | null;
  carencia_fim: string | null;
  usuarios_no_painel: number | null;
  usuarios_extras: number;
  unidades_extras: number;
  recursos: Record<RecursoPago, boolean>;
}

const HORA_MS = 60 * 60 * 1000;

/** "AAAA-MM" do instante no fuso do pet shop (America/Sao_Paulo). */
export function mesDoPetShop(agora: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PLANO_CONFIG.fusoHorario,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(agora);
  const ano = parts.find((p) => p.type === "year")?.value ?? "1970";
  const mes = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${ano}-${mes}`;
}

async function lerPlanoRow(tenant: string): Promise<PlanoRow> {
  const row = await get<PlanoRow>(
    "SELECT * FROM tenant_plano WHERE tenant_id = ?",
    [tenant],
  );
  return row ?? {
    tenant_id: tenant,
    plano: "gratis",
    ativado_em: "",
    origem: "",
    observacao: "",
    usuarios_extras: 0,
    unidades_extras: 0,
    carencia_mes: "",
    carencia_inicio: "",
  };
}

export async function usoDoMes(tenant: string, mes: string): Promise<number> {
  const row = await get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    [tenant, mes],
  );
  return Number(row?.n ?? 0);
}

/** Abre a carência do mês uma única vez (a primeira vez que o teto é visto). */
async function garantirCarencia(tenant: string, mes: string, agora: Date): Promise<string> {
  await run(
    `INSERT INTO tenant_plano (tenant_id, carencia_mes, carencia_inicio) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       carencia_mes = excluded.carencia_mes,
       carencia_inicio = excluded.carencia_inicio,
       updated_at = datetime('now')
     WHERE tenant_plano.carencia_mes <> excluded.carencia_mes`,
    [tenant, mes, agora.toISOString()],
  );
  const row = await get<{ carencia_inicio: string }>(
    "SELECT carencia_inicio FROM tenant_plano WHERE tenant_id = ?",
    [tenant],
  );
  return row?.carencia_inicio || agora.toISOString();
}

export async function estadoDoPlano(tenant: string, agora: Date = new Date()): Promise<EstadoPlano> {
  const row = await lerPlanoRow(tenant);
  const mes = mesDoPetShop(agora);
  const uso = await usoDoMes(tenant, mes);
  const pago = row.plano === "pago";
  const base = {
    plano: row.plano,
    ativado_em: row.ativado_em,
    origem: row.origem,
    mes,
    uso,
    usuarios_extras: Number(row.usuarios_extras ?? 0),
    unidades_extras: Number(row.unidades_extras ?? 0),
    recursos: { avisos_vacina: pago, venda_balcao: pago, sem_marca: pago },
  };
  if (pago) {
    return {
      ...base,
      teto: null,
      ilimitado: true,
      estado: "livre",
      carencia_inicio: null,
      carencia_fim: null,
      usuarios_no_painel: null,
    };
  }
  const teto = PLANO_CONFIG.gratis.atendimentosPorMes;
  let estado: EstadoUso = "livre";
  let inicio: string | null = null;
  let fim: string | null = null;
  if (uso >= teto) {
    inicio = row.carencia_mes === mes && row.carencia_inicio
      ? row.carencia_inicio
      : await garantirCarencia(tenant, mes, agora);
    const fimMs = new Date(inicio).getTime() + PLANO_CONFIG.carenciaHoras * HORA_MS;
    fim = new Date(fimMs).toISOString();
    estado = agora.getTime() < fimMs ? "carencia" : "bloqueado";
  }
  return {
    ...base,
    teto,
    ilimitado: false,
    estado,
    carencia_inicio: inicio,
    carencia_fim: fim,
    usuarios_no_painel: PLANO_CONFIG.gratis.usuariosNoPainel,
  };
}

/**
 * Conta o atendimento no mês em que foi concluído. Idempotente por
 * agendamento. Chamado SÓ na transição para `concluido`.
 */
export async function registrarAtendimentoConcluido(
  tenant: string,
  agendamento: { id: number; pet_id?: number | null },
  agora: Date = new Date(),
): Promise<boolean> {
  const res = await run(
    `INSERT OR IGNORE INTO uso_mensal (tenant_id, agendamento_id, pet_id, mes, concluido_em)
     VALUES (?, ?, ?, ?, ?)`,
    [tenant, agendamento.id, Number(agendamento.pet_id ?? 0), mesDoPetShop(agora), agora.toISOString()],
  );
  const contado = Number(res.changes ?? 0) > 0;
  if (contado) await estadoDoPlano(tenant, agora);
  return contado;
}

/** Bloqueia só a criação de NOVO atendimento depois da carência. */
export async function bloqueioNovoAtendimento(
  tenant: string,
  agora: Date = new Date(),
): Promise<EstadoPlano | null> {
  const estado = await estadoDoPlano(tenant, agora);
  return estado.estado === "bloqueado" ? estado : null;
}

/** Todo recurso de `RECURSOS_PAGOS` é liberado pelo plano pago. */
export async function recursoLiberado(tenant: string, _recurso: RecursoPago): Promise<boolean> {
  const row = await lerPlanoRow(tenant);
  return row.plano === "pago";
}

export async function marcaFacinVisivel(tenant: string): Promise<boolean> {
  return !(await recursoLiberado(tenant, "sem_marca"));
}

/** Ativação manual (suporte). Fica registrada no D1 com data e origem. */
export async function definirPlano(
  tenant: string,
  dados: { plano: Plano; observacao?: string; usuarios_extras?: number; unidades_extras?: number },
  agora: Date = new Date(),
): Promise<void> {
  await run(
    `INSERT INTO tenant_plano (tenant_id, plano, ativado_em, origem, observacao, usuarios_extras, unidades_extras)
     VALUES (?, ?, ?, 'manual', ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       plano = excluded.plano,
       ativado_em = excluded.ativado_em,
       origem = 'manual',
       observacao = excluded.observacao,
       usuarios_extras = excluded.usuarios_extras,
       unidades_extras = excluded.unidades_extras,
       updated_at = datetime('now')`,
    [
      tenant,
      dados.plano,
      agora.toISOString(),
      String(dados.observacao ?? "").slice(0, 200),
      Math.max(0, Math.floor(Number(dados.usuarios_extras ?? 0)) || 0),
      Math.max(0, Math.floor(Number(dados.unidades_extras ?? 0)) || 0),
    ],
  );
}
