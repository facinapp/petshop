/** Estado do plano no painel: uma leitura compartilhada por todas as telas. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";

export type EstadoUso = "livre" | "carencia" | "bloqueado";

export interface PlanoEstado {
  plano: "gratis" | "pago";
  ativado_em: string;
  origem: string;
  mes: string;
  uso: number;
  teto: number | null;
  ilimitado: boolean;
  estado: EstadoUso;
  carencia_inicio: string | null;
  carencia_fim: string | null;
  carencia_horas: number;
  usuarios_no_painel: number | null;
  usuarios_extras: number;
  unidades_extras: number;
  recursos: { avisos_vacina: boolean; venda_balcao: boolean; sem_marca: boolean };
}

let atual: PlanoEstado | null = null;
const ouvintes = new Set<(p: PlanoEstado | null) => void>();

export async function recarregarPlano(): Promise<PlanoEstado | null> {
  try {
    atual = await api<PlanoEstado>("GET", "/api/owner/plano");
  } catch {
    // Sem leitura do plano o painel segue normal; o servidor é quem decide.
  }
  ouvintes.forEach((fn) => fn(atual));
  return atual;
}

export function limparPlano(): void {
  atual = null;
  ouvintes.forEach((fn) => fn(null));
}

export function usePlano(): PlanoEstado | null {
  const [plano, setPlano] = useState<PlanoEstado | null>(atual);
  useEffect(() => {
    ouvintes.add(setPlano);
    if (!atual) recarregarPlano();
    return () => { ouvintes.delete(setPlano); };
  }, []);
  return plano;
}

const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

/** "2026-12" -> "dezembro". */
export function nomeDoMes(mes: string): string {
  const m = Number(mes.split("-")[1] ?? 0);
  return MESES[m - 1] ?? mes;
}

/** Data e hora no fuso de São Paulo, ex.: "sáb., 13/12 às 14:05". */
export function quandoSP(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const dia = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "2-digit", month: "2-digit" });
  const hora = d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
  return `${dia} às ${hora}`;
}

/** Horas inteiras que faltam até `iso` (mínimo 0). */
export function horasAte(iso: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 3_600_000));
}
