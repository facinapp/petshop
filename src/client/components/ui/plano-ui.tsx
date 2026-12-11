/** Peças visuais do plano: medidor do mês, aviso de carência e recurso travado. */
import type { ComponentChildren } from "preact";
import { horasAte, nomeDoMes, quandoSP, type PlanoEstado } from "../../lib/plano";

export function PlanoPill(props: { plano: PlanoEstado }) {
  const pago = props.plano.plano === "pago";
  return (
    <span class={`pill ${pago ? "pill-pago" : "pill-gratis"}`}>
      {pago ? "Plano pago" : "Plano grátis"}
    </span>
  );
}

/** Medidor de atendimentos concluídos no mês. */
export function UsoDoMes(props: { plano: PlanoEstado; compacto?: boolean; onAbrir?: () => void }) {
  const { plano } = props;
  const pct = plano.teto ? Math.min(100, Math.round((plano.uso / plano.teto) * 100)) : 100;
  const tom = plano.ilimitado ? "ok" : plano.estado === "bloqueado" ? "err" : plano.estado === "carencia" || pct >= 80 ? "warn" : "ok";
  const restante = plano.teto ? Math.max(0, plano.teto - plano.uso) : null;

  const corpo = (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)", fontWeight: 500 }}>
          Atendimentos em {nomeDoMes(plano.mes)}
        </p>
        <PlanoPill plano={plano} />
      </div>
      <p class="font-mono" style={{ margin: "8px 0 0", fontSize: props.compacto ? 26 : 34, fontWeight: 700, letterSpacing: "-0.02em" }}>
        {plano.uso}
        <span style={{ fontSize: props.compacto ? 15 : 18, color: "var(--color-text-muted)", fontWeight: 500 }}>
          {plano.ilimitado ? " sem limite" : ` de ${plano.teto}`}
        </span>
      </p>
      <div class={`uso-barra uso-${tom}`} role="progressbar" aria-valuemin={0} aria-valuemax={plano.teto ?? plano.uso} aria-valuenow={plano.uso}>
        <span style={{ width: `${plano.ilimitado ? 100 : pct}%` }} />
      </div>
      <p style={{ margin: "8px 0 0", fontSize: 14, color: "var(--color-text-secondary)", lineHeight: 1.4 }}>
        {plano.ilimitado && "Banhos, tosas e serviços sem teto no mês."}
        {!plano.ilimitado && plano.estado === "livre" && (
          restante === 1 ? "Falta 1 atendimento para o teto do grátis." : `Faltam ${restante} atendimentos para o teto do grátis.`
        )}
        {!plano.ilimitado && plano.estado === "carencia" && `Teto atingido. Carência até ${quandoSP(plano.carencia_fim)}.`}
        {!plano.ilimitado && plano.estado === "bloqueado" && "Teto atingido. Novos agendamentos pausados até o próximo mês."}
      </p>
    </>
  );

  if (props.onAbrir) {
    return (
      <button class="card card-botao uso-card" onClick={props.onAbrir} aria-label="Ver plano e uso do mês">
        {corpo}
      </button>
    );
  }
  return <div class="card uso-card">{corpo}</div>;
}

/** Faixa no topo do painel quando o teto do mês foi atingido. */
export function AvisoPlano(props: { plano: PlanoEstado | null; onAbrir: () => void }) {
  const p = props.plano;
  if (!p || p.ilimitado || p.estado === "livre") return null;
  const carencia = p.estado === "carencia";
  return (
    <div class={`aviso-plano ${carencia ? "aviso-warn" : "aviso-err"}`} role="status">
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontWeight: 700 }}>
          {carencia
            ? `Teto de ${p.teto} atendimentos atingido. Faltam ${horasAte(p.carencia_fim)}h de carência.`
            : "Novos agendamentos pausados neste mês."}
        </p>
        <p style={{ margin: "4px 0 0", fontSize: 14, lineHeight: 1.4 }}>
          {carencia
            ? "Até lá tudo segue normal. Depois, só novos agendamentos param; agenda marcada, caixa e fichas continuam."
            : "Agenda marcada, caixa, conclusão de atendimentos e fichas seguem normais. Novos horários voltam no mês que vem ou com o plano pago."}
        </p>
      </div>
      <button class="btn-ghost aviso-acao" onClick={props.onAbrir}>Ver plano</button>
    </div>
  );
}

/** Recurso do plano pago: explica o que é e onde o dado continua. */
export function RecursoTravado(props: { titulo: string; selo?: string; children: ComponentChildren; onVerPlano?: () => void }) {
  return (
    <div class="recurso-travado">
      <span class={`pill ${props.selo ? "pill-teto" : "pill-pago"}`} style={{ marginBottom: 8 }}>{props.selo ?? "Plano pago"}</span>
      <p style={{ margin: 0, fontWeight: 700, fontSize: 16 }}>{props.titulo}</p>
      <p style={{ margin: "6px 0 0", fontSize: 14, color: "var(--color-text-secondary)", lineHeight: 1.45 }}>
        {props.children}
      </p>
      {props.onVerPlano && (
        <button class="btn-ghost" style={{ paddingBottom: 0 }} onClick={props.onVerPlano}>Ver o que o plano pago libera</button>
      )}
    </div>
  );
}
