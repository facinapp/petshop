/** Tela Agenda — lista, criação e gestão de agendamentos. */
import { useEffect, useState } from "preact/hooks";
import { api, type Agendamento } from "../api";
import { formatBRL, formatPhone, hojeISO, statusPill } from "../lib/format";
import { recarregarPlano, usePlano } from "../lib/plano";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";
import { RecursoTravado } from "./ui/plano-ui";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

export function AgendaView(props: { onIrPlano?: () => void }) {
  const plano = usePlano();
  const novosPausados = plano?.estado === "bloqueado";
  const vendaLiberada = !plano || plano.recursos.venda_balcao;
  const [data, setData] = useState(hojeISO());
  const [lista, setLista] = useState<Agendamento[]>([]);
  const [detalhe, setDetalhe] = useState<Agendamento | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronta, setPronta] = useState(false);
  const [mostrarNovo, setMostrarNovo] = useState(false);
  const [servicos, setServicos] = useState<Array<{ id: number; name: string }>>([]);
  const [profissionais, setProfissionais] = useState<Array<{ id: number; name: string }>>([]);
  const [forma, setForma] = useState<Record<number, string>>({});
  const [produtoVenda, setProdutoVenda] = useState({ produto_id: 0, quantidade: 1, forma_pagamento: "pix" });
  const [produtos, setProdutos] = useState<Array<{ id: number; name: string; stock: number }>>([]);
  const [novo, setNovo] = useState({
    nome: "", telefone: "", pet_nome: "", pet_porte: "M",
    servico_id: 0, profissional_id: 0, hora: "08:00",
  });
  const [salvando, setSalvando] = useState(false);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<{ agendamentos: Agendamento[] }>("GET", `/api/owner/agendamentos?data=${d}`);
      setLista(r.agendamentos);
      const svc = await api<{ servicos: Array<{ id: number; name: string }> }>("GET", "/api/owner/servicos");
      setServicos(svc.servicos);
      const prof = await api<{ profissionais: Array<{ id: number; name: string }> }>("GET", "/api/owner/profissionais");
      setProfissionais(prof.profissionais);
      const prod = await api<{ produtos: Array<{ id: number; name: string; stock: number }> }>("GET", "/api/owner/produtos");
      setProdutos(prod.produtos);
      setPronta(true);
    } catch (e) {
      setLista([]);
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar a agenda.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  async function criarAgendamento() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      if (!novo.nome.trim() || !novo.telefone.trim() || !novo.pet_nome.trim()) {
        throw new Error("Informe tutor, telefone e nome do pet.");
      }
      if (!novo.servico_id || !novo.profissional_id) {
        throw new Error("Escolha o serviço e o profissional.");
      }
      const d = await api<{ ok: boolean; identifier: string }>("POST", "/api/owner/agendamentos", {
        nome: novo.nome,
        telefone: novo.telefone,
        pet_nome: novo.pet_nome,
        pet_porte: novo.pet_porte,
        servico_id: novo.servico_id,
        profissional_id: novo.profissional_id,
        data,
        hora: novo.hora,
      });
      setOk(`Agendamento ${d.identifier} criado.`);
      setMostrarNovo(false);
      setNovo({ nome: "", telefone: "", pet_nome: "", pet_porte: "M", servico_id: 0, profissional_id: 0, hora: "08:00" });
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
      recarregarPlano();
    } finally {
      setSalvando(false);
    }
  }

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
      setDetalhe(null);
      await carregar(data);
      if (status === "concluido") recarregarPlano();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function abrirDetalhe(b: Agendamento) {
    try {
      const d = await api<Agendamento>("GET", `/api/owner/agendamentos/${b.id}`);
      setDetalhe(d);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function venderProduto() {
    if (!detalhe) return;
    setErro("");
    setOk("");
    try {
      if (!produtoVenda.produto_id) throw new Error("Escolha o produto.");
      await api("POST", `/api/owner/agendamentos/${detalhe.id}/produtos`, produtoVenda);
      setOk("Produto lançado no atendimento.");
      setProdutoVenda({ produto_id: 0, quantidade: 1, forma_pagamento: "pix" });
      await abrirDetalhe(detalhe);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Carregando agenda..." linhas={4} />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={() => carregar(data)} />;

  return (
    <div>
      <ScreenHeader
        titulo="Agenda"
        subtitulo="Banhos e tosas do dia, com criação e acompanhamento."
        acao={
          <button class="btn-primary" style={{ width: "auto", padding: "0 14px", height: 48 }} onClick={() => setMostrarNovo((v) => !v)}>
            {mostrarNovo ? "Fechar" : "Novo"}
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

      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {mostrarNovo && novosPausados && plano && (
        <div style={{ marginBottom: 16 }}>
          <RecursoTravado selo="Teto do mês" titulo={`Novos agendamentos pausados em ${plano.mes.split("-")[1]}/${plano.mes.split("-")[0]}`} onVerPlano={props.onIrPlano}>
            O plano grátis chegou a {plano.teto} atendimentos concluídos neste mês e a carência de {plano.carencia_horas}h acabou.
            Os horários já marcados seguem normais: confirme, conclua e receba no caixa como sempre.
          </RecursoTravado>
        </div>
      )}

      {mostrarNovo && !novosPausados && (
        <div class="card" style={{ marginBottom: 16 }}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Agendar banho ou tosa</p>
          <label class="label" htmlFor="ag-nome">Nome do tutor</label>
          <input id="ag-nome" class="field" placeholder="Nome completo" value={novo.nome} onInput={(e) => setNovo({ ...novo, nome: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="ag-tel">Telefone com DDD</label>
            <input
              id="ag-tel" class="field" inputMode="tel" placeholder="(00) 00000-0000"
              value={novo.telefone}
              onInput={(e) => setNovo({ ...novo, telefone: formatPhone((e.target as HTMLInputElement).value) })}
            />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="ag-pet">Nome do pet</label>
            <input id="ag-pet" class="field" placeholder="Ex.: Thor" value={novo.pet_nome} onInput={(e) => setNovo({ ...novo, pet_nome: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="ag-porte">Porte</label>
            <select id="ag-porte" class="field" value={novo.pet_porte} onChange={(e) => setNovo({ ...novo, pet_porte: (e.target as HTMLSelectElement).value })}>
              <option value="P">Pequeno</option>
              <option value="M">Médio</option>
              <option value="G">Grande</option>
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="ag-svc">Serviço</label>
            <select id="ag-svc" class="field" value={novo.servico_id} onChange={(e) => setNovo({ ...novo, servico_id: Number((e.target as HTMLSelectElement).value) })}>
              <option value={0}>Escolha o serviço</option>
              {servicos.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="ag-prof">Profissional</label>
            <select id="ag-prof" class="field" value={novo.profissional_id} onChange={(e) => setNovo({ ...novo, profissional_id: Number((e.target as HTMLSelectElement).value) })}>
              <option value={0}>Escolha o profissional</option>
              {profissionais.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="ag-hora">Horário</label>
            <input id="ag-hora" class="field" placeholder="08:00" value={novo.hora} onInput={(e) => setNovo({ ...novo, hora: (e.target as HTMLInputElement).value })} />
          </div>
          <button class="btn-primary" style={{ marginTop: 16 }} disabled={salvando} onClick={criarAgendamento}>
            {salvando ? "Salvando..." : "Criar agendamento"}
          </button>
        </div>
      )}

      {lista.length === 0 && !mostrarNovo && (
        <EmptyState
          titulo="Agenda livre neste dia"
          texto="Crie o primeiro banho ou tosa para o pet aparecer aqui com tutor, horário e status."
          acao="Novo agendamento"
          onAcao={() => setMostrarNovo(true)}
        />
      )}

      {lista.map((b) => {
        const pill = statusPill(b.status);
        return (
          <button
            key={b.id}
            class="card"
            style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
            onClick={() => abrirDetalhe(b)}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{b.pet_name || "Pet"} · {b.tutor_name}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
              {b.servico_name} · {b.start_time} · {formatBRL(b.total)}
            </p>
            <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 13 }}>Código {b.identifier}</p>
          </button>
        );
      })}

      {detalhe && (
        <div class="card" style={{ marginTop: 8 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{detalhe.pet_name} · {detalhe.tutor_name}</p>
          <p style={{ margin: "6px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
            {detalhe.servico_name} com {detalhe.profissional_name}
          </p>
          <p class="font-mono" style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
            {detalhe.start_time} às {detalhe.end_time} · {formatBRL(detalhe.total)}
          </p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 13 }}>Código {detalhe.identifier}</p>

          <div class="touch-row">
            {detalhe.status === "agendado" && (
              <button class="btn-secondary" onClick={() => mudarStatus(detalhe.id, "confirmado")}>Confirmar</button>
            )}
            {detalhe.status === "confirmado" && (
              <>
                <select
                  class="field"
                  style={{ flex: 1 }}
                  value={forma[detalhe.id] ?? ""}
                  onChange={(e) => setForma({ ...forma, [detalhe.id]: (e.target as HTMLSelectElement).value })}
                >
                  <option value="">Pagamento...</option>
                  <option value="pix">Pix</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="cartao">Cartão</option>
                </select>
                <button class="btn-primary" style={{ flex: 1 }} onClick={() => mudarStatus(detalhe.id, "concluido")}>Concluir</button>
              </>
            )}
            {(detalhe.status === "agendado" || detalhe.status === "confirmado") && (
              <button class="btn-secondary" onClick={() => mudarStatus(detalhe.id, "cancelado")}>Cancelar</button>
            )}
          </div>

          {(detalhe.status === "confirmado" || detalhe.status === "concluido") && !vendaLiberada && (
            <div style={{ marginTop: 16 }}>
              <RecursoTravado titulo="Venda no balcão" onVerPlano={props.onIrPlano}>
                Lançar ração, petisco ou shampoo no atendimento faz parte do plano pago. O cadastro de produtos e o estoque seguem liberados.
              </RecursoTravado>
            </div>
          )}

          {(detalhe.status === "confirmado" || detalhe.status === "concluido") && vendaLiberada && (
            <div style={{ marginTop: 16, borderTop: "1px solid var(--color-border-hairline)", paddingTop: 16 }}>
              <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Lançar produto neste atendimento</p>
              <label class="label" htmlFor="ag-prod">Produto</label>
              <select
                id="ag-prod" class="field" value={produtoVenda.produto_id}
                onChange={(e) => setProdutoVenda({ ...produtoVenda, produto_id: Number((e.target as HTMLSelectElement).value) })}
              >
                <option value={0}>Escolha o produto</option>
                {produtos.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.stock} em estoque)</option>)}
              </select>
              <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
                <div style={{ flex: 1 }}>
                  <label class="label" htmlFor="ag-qtd">Quantidade</label>
                  <input
                    id="ag-qtd" class="field" type="number" min={1}
                    value={produtoVenda.quantidade}
                    onInput={(e) => setProdutoVenda({ ...produtoVenda, quantidade: Number((e.target as HTMLInputElement).value) })}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label class="label" htmlFor="ag-pay">Pagamento</label>
                  <select
                    id="ag-pay" class="field" value={produtoVenda.forma_pagamento}
                    onChange={(e) => setProdutoVenda({ ...produtoVenda, forma_pagamento: (e.target as HTMLSelectElement).value })}
                  >
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                  </select>
                </div>
              </div>
              <button class="btn-secondary" style={{ marginTop: 12 }} onClick={venderProduto}>Lançar produto</button>
            </div>
          )}

          <button class="btn-ghost" onClick={() => setDetalhe(null)}>Fechar</button>
        </div>
      )}
    </div>
  );
}
