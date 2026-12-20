/** Tela Plano: uso do mês, teto, carência e o que cada plano libera. */
import { useEffect, useState } from "preact/hooks";
import { quandoSP, recarregarPlano, usePlano } from "../lib/plano";
import { ErrorState, LoadingSkeleton, ScreenHeader } from "./ui/states";
import { UsoDoMes } from "./ui/plano-ui";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

const GRATIS = [
  "Página pública e agendamento do tutor em 3 passos",
  "Pets e tutores com a ficha completa do pet",
  "Carteira de vacina sempre guardada na ficha",
  "Agenda do dia, caixa do dia e lembretes no WhatsApp",
  "Pacotes de banho, assinatura e Hora de voltar",
];

const PAGOS: Array<{ chave: "avisos_vacina" | "venda_balcao" | "sem_marca" | null; titulo: string; texto: string }> = [
  { chave: null, titulo: "Atendimentos sem teto", texto: "Agenda cheia no sábado sem pausa no mês." },
  { chave: "avisos_vacina", titulo: "Avisos de vacina", texto: "Lista de vacinas vencendo e vencidas com mensagem pronta para o tutor." },
  { chave: "venda_balcao", titulo: "Venda no balcão", texto: "Ração, petisco e shampoo lançados no atendimento, com baixa no estoque." },
  { chave: "sem_marca", titulo: "Página só com a sua marca", texto: "Sem a linha do facin na página pública e na confirmação do agendamento." },
];

export function PlanoView() {
  const tlp = useThelinkpays();
  const plano = usePlano();
  const [tentou, setTentou] = useState(false);
  const [carregando, setCarregando] = useState(!plano);

  useEffect(() => {
    let vivo = true;
    recarregarPlano().finally(() => {
      if (!vivo) return;
      setCarregando(false);
      setTentou(true);
    });
    return () => { vivo = false; };
  }, []);

  if (!plano && carregando) return <LoadingSkeleton titulo="Lendo o plano..." linhas={3} />;
  if (!plano && tentou) {
    return <ErrorState mensagem="Não deu para ler o plano agora." onRetry={() => { setCarregando(true); recarregarPlano().finally(() => setCarregando(false)); }} />;
  }
  if (!plano) return null;

  const pago = plano.plano === "pago";

  return (
    <div>
      <ScreenHeader
        titulo="Plano"
        subtitulo={pago ? "Seu pet shop está no plano pago." : "Seu pet shop está no plano grátis."}
      />

      <UsoDoMes plano={plano} />

      {!pago && (
        <div class="card" style={{ marginTop: 12 }}>
          <p style={{ margin: 0, fontWeight: 700 }}>Como funciona o teto</p>
          <ol class="passos-plano">
            <li>Conta só atendimento <strong>concluído</strong>. Marcar ou cancelar não conta.</li>
            <li>Ao chegar a {plano.teto}, começa uma carência de {plano.carencia_horas}h e tudo segue normal.</li>
            <li>Depois da carência, só novos agendamentos param. Agenda marcada, caixa e fichas nunca travam.</li>
            <li>No dia 1º a contagem volta a zero.</li>
          </ol>
          {plano.estado !== "livre" && plano.carencia_inicio && (
            <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--color-text-muted)" }}>
              Teto atingido em {quandoSP(plano.carencia_inicio)}.
            </p>
          )}
        </div>
      )}

      <h2 class="secao-titulo">{pago ? "Liberado no seu plano" : "O plano pago libera"}</h2>
      <div class="lista-recursos">
        {PAGOS.map((r) => {
          const ativo = pago && (r.chave === null || plano.recursos[r.chave]);
          return (
            <div key={r.titulo} class={`recurso-linha ${ativo ? "recurso-ativo" : ""}`}>
              <span class="recurso-marca" aria-hidden="true">{ativo ? "✓" : "+"}</span>
              <div style={{ minWidth: 0 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{r.titulo}</p>
                <p style={{ margin: "2px 0 0", fontSize: 14, color: "var(--color-text-muted)", lineHeight: 1.4 }}>{r.texto}</p>
              </div>
            </div>
          );
        })}
      </div>

      {!pago && (
        <>
          <h2 class="secao-titulo">Sempre no grátis</h2>
          <div class="card">
            {GRATIS.map((g) => (
              <p key={g} style={{ margin: "0 0 8px", fontSize: 15, color: "var(--color-text-secondary)" }}>· {g}</p>
            ))}
            <p style={{ margin: "4px 0 0", fontSize: 14, color: "var(--color-text-muted)" }}>
              {plano.usuarios_no_painel === 1 ? "1 acesso ao painel." : `${plano.usuarios_no_painel} acessos ao painel.`}
            </p>
          </div>
        </>
      )}

      {pago && (
        <div class="card" style={{ marginTop: 12 }}>
          <p style={{ margin: 0, fontWeight: 700 }}>Detalhes</p>
          {plano.ativado_em && (
            <p style={{ margin: "6px 0 0", fontSize: 14, color: "var(--color-text-secondary)" }}>
              Ativado em {quandoSP(plano.ativado_em)} pelo time do facin.
            </p>
          )}
          <p style={{ margin: "6px 0 0", fontSize: 14, color: "var(--color-text-secondary)" }}>
            Usuários extras no painel: {plano.usuarios_extras} · Unidades extras: {plano.unidades_extras}
          </p>
        </div>
      )}

      <AssinarThelinkpays estado={tlp} />
      {!tlp?.ligado && (<>
      <div class="card ativar-card">
        <p style={{ margin: 0, fontWeight: 700, fontSize: 17 }}>
          {pago ? "Precisa de mais um acesso ou de outra unidade?" : "Quer o plano pago?"}
        </p>
        <p style={{ margin: "6px 0 0", fontSize: 15, lineHeight: 1.45 }}>
          A ativação é feita pelo time do facin, sem cobrança automática no seu cartão ou no Pix.
          Mande uma mensagem com o nome do pet shop e a gente combina com você.
        </p>
        <a
          class="btn-primary"
          style={{ textDecoration: "none", marginTop: 14 }}
          href="mailto:suporte@facin.app?subject=Plano%20do%20pet%20shop"
        >
          Falar com o facin
        </a>
      </div>
      </>)}
    </div>
  );
}
