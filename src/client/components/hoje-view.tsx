/** Tela Hoje — resumo do dia, próximos atendimentos e ações rápidas. */
import { useEffect, useState } from "preact/hooks";
import { api, type Agendamento } from "../api";
import { formatBRL, hojeISO, statusPill } from "../lib/format";
import { recarregarPlano, usePlano } from "../lib/plano";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";
import { UsoDoMes } from "./ui/plano-ui";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

export function HojeView(props: { onIrAgenda?: () => void; onIrLembretes?: () => void; onIrPlano?: () => void }) {
  const plano = usePlano();
  const [data, setData] = useState(hojeISO());
  const [resumo, setResumo] = useState<null | {
    total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[];
  }>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [forma, setForma] = useState<Record<number, string>>({});
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<{ total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[] }>(
        "GET", `/api/owner/resumo?data=${d}`,
      );
      setResumo(r);
    } catch (e) {
      setResumo(null);
      setErro((e as Error).message || "Não foi possível carregar o dia.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  async function mudarStatus(id: number, status: string) {
    setErro("");
    setOk("");
    try {
      const body: Record<string, unknown> = { status };
      if (status === "concluido") {
        const f = forma[id];
        if (!f) { setErro("Escolha a forma de pagamento para concluir."); return; }
        body.forma_pagamento = f;
      }
      await api("PATCH", `/api/owner/agendamentos/${id}/status`, body);
      setOk(status === "cancelado" ? "Agendamento cancelado." : status === "concluido" ? "Atendimento concluído." : "Agendamento confirmado.");
      await carregar(data);
      if (status === "concluido") recarregarPlano();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !resumo) return <LoadingSkeleton titulo="Montando o dia..." linhas={4} />;
  if (!resumo && erro) return <ErrorState mensagem={erro} onRetry={() => carregar(data)} />;

  return (
    <div>
      <ScreenHeader
        titulo="Hoje"
        subtitulo="O que acontece na loja neste dia."
        acao={
          <button class="btn-secondary" style={{ width: "auto", padding: "0 14px", height: 48 }} onClick={props.onIrAgenda}>
            Agenda
          </button>
        }
      />

      <div style={{ marginBottom: 16 }}>
        <DateInput
          key={data}
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>

      {plano && (
        <div style={{ marginBottom: 16 }}>
          <UsoDoMes plano={plano} compacto onAbrir={props.onIrPlano} />
        </div>
      )}

      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {resumo && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{resumo.total}</p>
            <p style={{ margin: 0, color: "var(--color-text-muted)", fontSize: 13 }}>atendimentos</p>
          </div>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{formatBRL(resumo.receita)}</p>
            <p style={{ margin: 0, color: "var(--color-text-muted)", fontSize: 13 }}>receita</p>
          </div>
        </div>
      )}

      <div class="touch-row" style={{ marginBottom: 16 }}>
        <button class="btn-secondary" onClick={props.onIrAgenda}>Novo agendamento</button>
        <button class="btn-secondary" onClick={props.onIrLembretes}>Lembretes</button>
      </div>

      <h2 style={{ fontSize: 18, margin: "8px 0 12px" }}>Próximos</h2>
      {resumo?.proximos.length === 0 && (
        <EmptyState
          titulo="Nada neste dia"
          texto="Quando houver banhos ou tosas, eles aparecem aqui. Você também pode criar pela Agenda."
          acao="Abrir agenda"
          onAcao={props.onIrAgenda}
        />
      )}
      {resumo?.proximos.map((b) => {
        const pill = statusPill(b.status);
        return (
          <div key={b.id} class="card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{b.pet_name || "Pet"} · {b.tutor_name}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
              {b.servico_name} com {b.profissional_name}
              {b.pet_porte ? ` · porte ${b.pet_porte}` : ""}
            </p>
            <p class="font-mono" style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
              {b.start_time} às {b.end_time} · {formatBRL(b.total)}
            </p>
            {b.sinal_status === "pendente" && (
              <p style={{ margin: "8px 0 0", color: "var(--color-warn-text)", background: "var(--color-warn-bg)", borderRadius: 8, padding: "8px 10px", fontSize: 14 }}>
                Sinal de {formatBRL(b.sinal_valor)} aguardando confirmação.
                <button
                  class="btn-ghost"
                  style={{ marginLeft: 8, padding: 0, minHeight: 0, color: "var(--color-warn-text)" }}
                  onClick={async () => {
                    await api("POST", `/api/owner/agendamentos/${b.id}/sinal-confirmado`);
                    await carregar(data);
                  }}
                >
                  Confirmar recebimento
                </button>
              </p>
            )}
            {b.credito_origem === "avulso" && b.origem === "agendamento_publico" && (b.status === "agendado" || b.status === "confirmado") && (
              <p style={{ margin: "8px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
                Marcado pela agenda online, cobrado avulso.
                <button
                  class="btn-ghost"
                  style={{ marginLeft: 8, padding: 0, minHeight: 0 }}
                  onClick={async () => {
                    try {
                      await api("POST", `/api/owner/agendamentos/${b.id}/usar-credito`);
                      await carregar(data);
                    } catch (e) {
                      window.alert((e as Error).message);
                    }
                  }}
                >
                  Usar pacote ou assinatura
                </button>
              </p>
            )}
            <div class="touch-row">
              {b.status === "agendado" && (
                <button class="btn-secondary" onClick={() => mudarStatus(b.id, "confirmado")}>Confirmar</button>
              )}
              {b.status === "confirmado" && (
                <>
                  <select
                    class="field"
                    style={{ flex: 1, minWidth: 120 }}
                    value={forma[b.id] ?? ""}
                    onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}
                  >
                    <option value="">Pagamento...</option>
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                  </select>
                  <button class="btn-primary" style={{ flex: 1 }} onClick={() => mudarStatus(b.id, "concluido")}>Concluir</button>
                </>
              )}
              {(b.status === "agendado" || b.status === "confirmado") && (
                <button class="btn-secondary" onClick={() => mudarStatus(b.id, "cancelado")}>Cancelar</button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
