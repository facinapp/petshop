/** Tela Lembretes — fila do WhatsApp, hora de voltar e vacinas. */
import { useEffect, useState } from "preact/hooks";
import { api, type FilaItem, type RetornoItem, type VacinaAlerta } from "../api";
import { formatDateInput } from "./date-input";
import { RecursoTravado } from "./ui/plano-ui";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

export function LembretesView(props: { onIrPlano?: () => void }) {
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [retorno, setRetorno] = useState<RetornoItem[]>([]);
  const [vacinas, setVacinas] = useState<VacinaAlerta[]>([]);
  const [vacinasTravadas, setVacinasTravadas] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronta, setPronta] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
      const ret = await api<{ lista: RetornoItem[] }>("GET", "/api/retencao/retorno");
      setRetorno(ret.lista);
      const vac = await api<{ lista: VacinaAlerta[]; bloqueado?: boolean }>("GET", "/api/retencao/vacinas");
      setVacinas(vac.lista);
      setVacinasTravadas(Boolean(vac.bloqueado));
      setPronta(true);
    } catch (e) {
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar os lembretes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function marcarEnviado(id: number) {
    setErro("");
    setOk("");
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      setOk("Marcado como enviado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Montando a fila..." linhas={3} />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  const confirmacoes = fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente");
  const lembretes = fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente");
  const pendentes = [...confirmacoes, ...lembretes];
  const tudoVazio = pendentes.length === 0 && retorno.length === 0 && vacinas.length === 0 && !vacinasTravadas;

  return (
    <div>
      <ScreenHeader
        titulo="Lembretes"
        subtitulo="Confirmações, retornos e vacinas para avisar no WhatsApp."
      />
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {tudoVazio && (
        <EmptyState
          titulo="Nada pendente"
          texto="Quando houver confirmação, retorno ou vacina na janela, a mensagem aparece aqui pronta para o WhatsApp."
        />
      )}

      <h2 style={{ fontSize: 18, margin: "8px 0 12px" }}>Fila do WhatsApp</h2>
      {pendentes.length === 0 && !tudoVazio && (
        <p style={{ color: "var(--color-text-muted)" }}>Nada pendente para enviar.</p>
      )}
      {pendentes.map((f) => (
        <div key={f.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>
            {f.tutor_name}{f.pet_name ? ` · ${f.pet_name}` : ""} · {f.identifier}
          </p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 13 }}>
            {f.tipo === "confirmacao" ? "Confirmação" : "Lembrete"}
          </p>
          <p style={{ margin: "6px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{f.mensagem}</p>
          <div class="touch-row">
            <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", flex: 1 }}>
              Enviar no WhatsApp
            </a>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => marcarEnviado(f.id)}>
              Marcar enviado
            </button>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Hora de voltar</h2>
      {retorno.length === 0 && !tudoVazio && (
        <p style={{ color: "var(--color-text-muted)" }}>Nenhum pet sumido por aqui.</p>
      )}
      {retorno.map((r) => (
        <div key={`${r.tutor_id}-${r.pet_id}`} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{r.pet_name} · {r.tutor_name}</p>
          <p style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
            Último banho {formatDateInput(r.ultima_visita)} · {r.dias_sem_visita} dias sem visita
          </p>
          {r.mensagem && <p style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{r.mensagem}</p>}
          {r.whatsapp_link && (
            <a href={r.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none" }}>
              Chamar no WhatsApp
            </a>
          )}
        </div>
      ))}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Vacinas vencendo</h2>
      {vacinasTravadas && (
        <RecursoTravado titulo="Avisos de vacina vencendo" onVerPlano={props.onIrPlano}>
          A lista de vacinas vencendo, com a mensagem pronta para o tutor, faz parte do plano pago.
          A carteira de vacina de cada pet continua guardada e visível na ficha do pet.
        </RecursoTravado>
      )}
      {!vacinasTravadas && vacinas.length === 0 && !tudoVazio && (
        <p style={{ color: "var(--color-text-muted)" }}>Nenhuma vacina na janela de alerta.</p>
      )}
      {vacinas.map((v) => (
        <div key={v.vacina_id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{v.pet_name} · {v.vacina_nome}</p>
          <p style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
            {v.tutor_name}
            {v.vencida
              ? ` · vencida em ${formatDateInput(v.proxima_dose)}`
              : ` · próxima dose ${formatDateInput(v.proxima_dose)} (${v.dias_para_dose} dias)`}
          </p>
          {v.mensagem && <p style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{v.mensagem}</p>}
          {v.whatsapp_link && (
            <a href={v.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none" }}>
              Avisar no WhatsApp
            </a>
          )}
        </div>
      ))}
    </div>
  );
}
