/** Painel do dono — Hoje, Pets, Tutores e Caixa. */
import { useEffect, useState } from "preact/hooks";
import {
  api, getToken, setToken,
  type Agendamento, type Tutor, type Pet, type Vacina, type VacinaAlerta, type FilaItem, type RetornoItem,
} from "./api";
import { LoginView } from "./components/login-view";
import { SettingsView } from "./components/settings-view";
import { MessagesView } from "./components/messages-view";
import { DateInput, parseDateInput, formatDateInput } from "./components/date-input";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function statusPill(status: string): { bg: string; color: string; label: string } {
  switch (status) {
    case "agendado": return { bg: "#FBF0D9", color: "#78440A", label: "Agendado" };
    case "confirmado": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Confirmado" };
    case "concluido": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Concluído" };
    case "cancelado": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Cancelado" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

function labelPorte(porte: string): string {
  if (porte === "P") return "Pequeno";
  if (porte === "G") return "Grande";
  return "Médio";
}

type Aba = "hoje" | "pets" | "tutores" | "caixa" | "mensagens" | "config";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [aba, setAba] = useState<Aba>("hoje");

  useEffect(() => {
    const token = getToken();
    if (!token) {
      api<{ hasPin: boolean; accessConfigured?: boolean }>("GET", "/api/owner/status")
        .then((s) => {
          if (!s.hasPin && !s.accessConfigured) setLogado(true);
          setChecando(false);
        })
        .catch(() => setChecando(false));
    } else {
      setLogado(true);
      setChecando(false);
    }
  }, []);

  if (checando) return <p style={{ padding: 20, color: "#57534C" }}>Carregando...</p>;
  if (!logado) return <LoginView onLogin={() => setLogado(true)} />;

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 20px 96px" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 24, color: "#12663D" }}>facin</p>
        <div style={{ display: "flex", gap: 8 }}>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("mensagens")}>
            Mensagens
          </button>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("config")}>
            Ajustes
          </button>
          <button
            class="btn-secondary"
            style={{ width: "auto", height: 40, padding: "0 12px" }}
            onClick={() => { setToken(null); setLogado(false); }}
          >
            Sair
          </button>
        </div>
      </header>

      {aba === "hoje" && <Hoje />}
      {aba === "pets" && <PetsTab />}
      {aba === "tutores" && <TutoresTab />}
      {aba === "caixa" && <CaixaTab />}
      {aba === "mensagens" && <MessagesView />}
      {aba === "config" && <SettingsView />}

      <nav
        style={{
          position: "fixed", left: 0, right: 0, bottom: 0, background: "#FAF8F4",
          borderTop: "1px solid #D4CEC2", display: "flex", zIndex: 10,
        }}
      >
        {(["hoje", "pets", "tutores", "caixa"] as const).map((t) => (
          <button
            key={t}
            style={{
              flex: 1, height: 64, border: "none", cursor: "pointer",
              background: "none", color: aba === t ? "#12663D" : "#57534C",
              fontWeight: aba === t ? 700 : 500, fontSize: 14,
            }}
            onClick={() => setAba(t)}
          >
            {t === "hoje" && "Hoje"}
            {t === "pets" && "Pets"}
            {t === "tutores" && "Tutores"}
            {t === "caixa" && "Caixa"}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Hoje() {
  const [data, setData] = useState(hojeISO());
  const [resumo, setResumo] = useState<null | {
    total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[];
  }>(null);
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [retorno, setRetorno] = useState<RetornoItem[]>([]);
  const [vacinas, setVacinas] = useState<VacinaAlerta[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [forma, setForma] = useState<Record<number, string>>({});
  const [carregando, setCarregando] = useState(true);
  const [mostrarNovo, setMostrarNovo] = useState(false);
  const [servicos, setServicos] = useState<Array<{ id: number; name: string }>>([]);
  const [profissionais, setProfissionais] = useState<Array<{ id: number; name: string }>>([]);
  const [novo, setNovo] = useState({
    nome: "", telefone: "", pet_nome: "", pet_porte: "M",
    servico_id: 0, profissional_id: 0, hora: "08:00",
  });
  const [salvando, setSalvando] = useState(false);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<{ total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[] }>(
        "GET", `/api/owner/resumo?data=${d}`,
      );
      setResumo(r);
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
      const ret = await api<{ lista: RetornoItem[] }>("GET", "/api/retencao/retorno");
      setRetorno(ret.lista);
      const vac = await api<{ lista: VacinaAlerta[] }>("GET", "/api/retencao/vacinas");
      setVacinas(vac.lista);
      const svc = await api<{ servicos: Array<{ id: number; name: string }> }>("GET", "/api/owner/servicos");
      setServicos(svc.servicos);
      const prof = await api<{ profissionais: Array<{ id: number; name: string }> }>("GET", "/api/owner/profissionais");
      setProfissionais(prof.profissionais);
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
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(id: number) {
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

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
    } finally {
      setSalvando(false);
    }
  }

  const confirmacoes = fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente");
  const lembretes = fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente");

  if (carregando && !resumo) {
    return <p style={{ color: "#57534C" }}>Carregando...</p>;
  }

  if (!resumo && erro) {
    return (
      <div>
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={() => carregar(data)}>Tentar de novo</button>
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Dia organizado</h1>
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {ok && <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>{ok}</p>}

      <button class="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setMostrarNovo((v) => !v)}>
        {mostrarNovo ? "Fechar formulário" : "Novo agendamento"}
      </button>
      {mostrarNovo && (
        <div class="card" style={{ marginBottom: 16 }}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Agendar banho ou tosa</p>
          <label class="label" htmlFor="novo-nome">Nome do tutor</label>
          <input id="novo-nome" class="field" placeholder="Nome completo" value={novo.nome} onInput={(e) => setNovo({ ...novo, nome: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="novo-tel">Telefone com DDD</label>
            <input id="novo-tel" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={novo.telefone} onInput={(e) => setNovo({ ...novo, telefone: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="novo-pet">Nome do pet</label>
            <input id="novo-pet" class="field" placeholder="Ex.: Thor" value={novo.pet_nome} onInput={(e) => setNovo({ ...novo, pet_nome: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="novo-porte">Porte</label>
            <select id="novo-porte" class="field" value={novo.pet_porte} onChange={(e) => setNovo({ ...novo, pet_porte: (e.target as HTMLSelectElement).value })}>
              <option value="P">Pequeno</option>
              <option value="M">Médio</option>
              <option value="G">Grande</option>
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="novo-servico">Serviço</label>
            <select id="novo-servico" class="field" value={novo.servico_id} onChange={(e) => setNovo({ ...novo, servico_id: Number((e.target as HTMLSelectElement).value) })}>
              <option value={0}>Escolha o serviço</option>
              {servicos.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="novo-prof">Profissional</label>
            <select id="novo-prof" class="field" value={novo.profissional_id} onChange={(e) => setNovo({ ...novo, profissional_id: Number((e.target as HTMLSelectElement).value) })}>
              <option value={0}>Escolha o profissional</option>
              {profissionais.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="novo-hora">Horário</label>
            <input id="novo-hora" class="field" placeholder="08:00" value={novo.hora} onInput={(e) => setNovo({ ...novo, hora: (e.target as HTMLInputElement).value })} />
          </div>
          <button class="btn-primary" style={{ marginTop: 16 }} disabled={salvando} onClick={criarAgendamento}>
            {salvando ? "Salvando..." : "Criar agendamento"}
          </button>
        </div>
      )}

      {resumo && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{resumo.total}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>atendimentos no dia</p>
          </div>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{formatBRL(resumo.receita)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>receita do dia</p>
          </div>
        </div>
      )}

      <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Agenda</h2>
      {resumo?.proximos.length === 0 && <p style={{ color: "#57534C" }}>Nada agendado neste dia.</p>}
      {resumo?.proximos.map((b) => {
        const pill = statusPill(b.status);
        return (
          <div key={b.id} class="card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{b.pet_name || "Pet"} · {b.tutor_name}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              {b.servico_name} com {b.profissional_name}
              {b.pet_porte ? ` · porte ${b.pet_porte}` : ""}
            </p>
            <p class="font-mono" style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {b.start_time} às {b.end_time} · {formatBRL(b.total)}
              {b.credito_origem !== "avulso" ? ` · ${b.credito_origem}` : ""}
            </p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>Código {b.identifier}</p>
            {b.sinal_status === "pendente" && (
              <p style={{ margin: "8px 0 0", color: "#78440A", background: "#FBF0D9", borderRadius: 8, padding: "8px 10px", fontSize: 14 }}>
                Sinal de {formatBRL(b.sinal_valor)} aguardando confirmação.
                <button
                  style={{ background: "none", border: "none", color: "#78440A", fontWeight: 700, marginLeft: 8, cursor: "pointer" }}
                  onClick={async () => {
                    await api("POST", `/api/owner/agendamentos/${b.id}/sinal-confirmado`);
                    await carregar(data);
                  }}
                >
                  Confirmar recebimento
                </button>
              </p>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              {b.status === "agendado" && (
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "confirmado")}>
                  Confirmar
                </button>
              )}
              {b.status === "confirmado" && (
                <>
                  <select
                    class="field"
                    style={{ height: 44, flex: 1 }}
                    value={forma[b.id] ?? ""}
                    onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}
                  >
                    <option value="">Pagamento...</option>
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                  </select>
                  <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "concluido")}>
                    Concluir
                  </button>
                </>
              )}
              {(b.status === "agendado" || b.status === "confirmado") && (
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "cancelado")}>
                  Cancelar
                </button>
              )}
            </div>
          </div>
        );
      })}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Fila do WhatsApp</h2>
      {confirmacoes.length === 0 && lembretes.length === 0 && (
        <p style={{ color: "#57534C" }}>Nada pendente para enviar.</p>
      )}
      {[...confirmacoes, ...lembretes].map((f) => (
        <div key={f.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>
            {f.tutor_name}{f.pet_name ? ` · ${f.pet_name}` : ""} · {f.identifier}
          </p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>
            {f.tipo === "confirmacao" ? "Confirmação" : "Lembrete"}
          </p>
          <p style={{ margin: "6px 0", color: "#4A4640", fontSize: 14 }}>{f.mensagem}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
              Enviar no WhatsApp
            </a>
            <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => marcarEnviado(f.id)}>
              Marcar enviado
            </button>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Hora de voltar</h2>
      {retorno.length === 0 && <p style={{ color: "#57534C" }}>Nenhum pet sumido por aqui.</p>}
      {retorno.map((r) => (
        <div key={`${r.tutor_id}-${r.pet_id}`} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{r.pet_name} · {r.tutor_name}</p>
          <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
            Último banho {formatDateInput(r.ultima_visita)} · {r.dias_sem_visita} dias sem visita
          </p>
          {r.mensagem && <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>{r.mensagem}</p>}
          {r.whatsapp_link && (
            <a href={r.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44 }}>
              Chamar no WhatsApp
            </a>
          )}
        </div>
      ))}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Vacinas vencendo</h2>
      {vacinas.length === 0 && <p style={{ color: "#57534C" }}>Nenhuma vacina na janela de alerta.</p>}
      {vacinas.map((v) => (
        <div key={v.vacina_id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{v.pet_name} · {v.vacina_nome}</p>
          <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
            {v.tutor_name}
            {v.vencida
              ? ` · vencida em ${formatDateInput(v.proxima_dose)}`
              : ` · próxima dose ${formatDateInput(v.proxima_dose)} (${v.dias_para_dose} dias)`}
          </p>
          {v.mensagem && <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>{v.mensagem}</p>}
          {v.whatsapp_link && (
            <a href={v.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44 }}>
              Avisar no WhatsApp
            </a>
          )}
        </div>
      ))}
    </div>
  );
}

function PetsTab() {
  const [pets, setPets] = useState<Pet[]>([]);
  const [alertas, setAlertas] = useState<VacinaAlerta[]>([]);
  const [selecionado, setSelecionado] = useState<null | (Pet & { vacinas: Vacina[] })>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronto, setPronto] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const p = await api<{ pets: Pet[] }>("GET", "/api/owner/pets");
      setPets(p.pets);
      const vac = await api<{ lista: VacinaAlerta[] }>("GET", "/api/retencao/vacinas");
      setAlertas(vac.lista);
      setPronto(true);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar os pets.");
      setPronto(false);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function abrirPet(pet: Pet) {
    try {
      const d = await api<Pet & { vacinas: Vacina[] }>("GET", `/api/owner/pets/${pet.id}`);
      setSelecionado(d);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  function resumoVacinas(petId: number): string {
    const doPet = alertas.filter((a) => a.pet_id === petId);
    if (doPet.length === 0) return "Vacinas em dia";
    const vencidas = doPet.filter((a) => a.vencida).length;
    if (vencidas > 0) return `${vencidas} vacina(s) vencida(s)`;
    return `${doPet.length} vacina(s) na janela`;
  }

  if (carregando && !pronto) return <p style={{ color: "#57534C" }}>Carregando...</p>;
  if (!pronto && erro) {
    return (
      <div>
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={carregar}>Tentar de novo</button>
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Pets</h1>
      <p style={{ color: "#57534C", margin: "0 0 16px" }}>Ficha e vacinas de cada pet.</p>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {pets.map((p) => {
        const temAlerta = alertas.some((a) => a.pet_id === p.id);
        return (
          <button
            key={p.id}
            class="card"
            style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
            onClick={() => abrirPet(p)}
          >
            <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {p.tutor_name} · {labelPorte(p.porte)}
              {p.raca ? ` · ${p.raca}` : ""}
            </p>
            <span
              class="pill"
              style={{
                marginTop: 8,
                background: temAlerta ? "#FBF0D9" : "#E3F1EA",
                color: temAlerta ? "#78440A" : "#0D4F2F",
              }}
            >
              {resumoVacinas(p.id)}
            </span>
          </button>
        );
      })}
      {pets.length === 0 && <p style={{ color: "#57534C" }}>Nenhum pet cadastrado ainda.</p>}

      {selecionado && (
        <div class="card" style={{ marginTop: 16 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{selecionado.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
            Tutor {selecionado.tutor_name} · {selecionado.tutor_phone}
          </p>
          <p style={{ margin: "4px 0 0", color: "#4A4640", fontSize: 14 }}>
            {selecionado.especie} · porte {selecionado.porte}
            {selecionado.peso > 0 ? ` · ${selecionado.peso} kg` : ""}
          </p>
          {selecionado.observacoes && (
            <p style={{ margin: "8px 0 0", color: "#4A4640", fontSize: 14 }}>{selecionado.observacoes}</p>
          )}
          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Vacinas</h3>
          {selecionado.vacinas.length === 0 && (
            <p style={{ color: "#57534C", fontSize: 14 }}>Nenhuma vacina registrada.</p>
          )}
          {selecionado.vacinas.map((v) => (
            <p key={v.id} style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
              {v.nome}
              {v.aplicada_em ? ` · aplicada ${formatDateInput(v.aplicada_em)}` : ""}
              {v.proxima_dose ? ` · próxima ${formatDateInput(v.proxima_dose)}` : ""}
            </p>
          ))}
          <button
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "12px 0 0", cursor: "pointer" }}
            onClick={() => setSelecionado(null)}
          >
            Fechar
          </button>
        </div>
      )}
    </div>
  );
}

function TutoresTab() {
  const [tutores, setTutores] = useState<Tutor[]>([]);
  const [selecionado, setSelecionado] = useState<Tutor | null>(null);
  const [pacotesTutor, setPacotesTutor] = useState<Array<{ pacote_nome: string; creditos_restantes: number; valido_ate: string }>>([]);
  const [assinatura, setAssinatura] = useState<null | { banhos_mes: number; preco_mensal: number; inicio: string }>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronto, setPronto] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ tutores: Tutor[] }>("GET", "/api/owner/tutores");
      setTutores(d.tutores);
      setPronto(true);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar os tutores.");
      setPronto(false);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function abrirTutor(t: Tutor) {
    setSelecionado(t);
    try {
      const p = await api<{ pacotes: typeof pacotesTutor }>("GET", `/api/owner/tutores/${t.id}/pacotes`);
      setPacotesTutor(p.pacotes);
      const s = await api<{ assinatura: typeof assinatura }>("GET", `/api/owner/tutores/${t.id}/assinatura`);
      setAssinatura(s.assinatura);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronto) return <p style={{ color: "#57534C" }}>Carregando...</p>;
  if (!pronto && erro) {
    return (
      <div>
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={carregar}>Tentar de novo</button>
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Tutores</h1>
      <p style={{ color: "#57534C", margin: "0 0 16px" }}>Cliente voltando mantém a loja cheia.</p>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {tutores.map((t) => (
        <button
          key={t.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
          onClick={() => abrirTutor(t)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{t.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{t.phone}</p>
          {t.assinante === 1 && (
            <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F", marginTop: 8 }}>Assinante</span>
          )}
        </button>
      ))}
      {tutores.length === 0 && <p style={{ color: "#57534C" }}>Nenhum tutor cadastrado ainda.</p>}

      {selecionado && (
        <div class="card" style={{ marginTop: 16 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{selecionado.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{selecionado.phone}</p>
          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Pacotes de banho</h3>
          {pacotesTutor.length === 0 && <p style={{ color: "#57534C", fontSize: 14 }}>Nenhum pacote comprado.</p>}
          {pacotesTutor.map((p, i) => (
            <p key={i} style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
              {p.pacote_nome} · {p.creditos_restantes} banhos · válido até {formatDateInput(p.valido_ate)}
            </p>
          ))}
          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Assinatura</h3>
          {assinatura ? (
            <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
              {assinatura.banhos_mes === 0 ? "Ilimitada" : `${assinatura.banhos_mes} banhos/mês`} · {formatBRL(assinatura.preco_mensal)}/mês · desde {formatDateInput(assinatura.inicio)}
            </p>
          ) : (
            <p style={{ color: "#57534C", fontSize: 14 }}>Sem assinatura ativa.</p>
          )}
          <button
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "12px 0 0", cursor: "pointer" }}
            onClick={() => setSelecionado(null)}
          >
            Fechar
          </button>
        </div>
      )}
    </div>
  );
}

function CaixaTab() {
  const [data, setData] = useState(hojeISO());
  const [caixa, setCaixa] = useState<null | {
    total: number; por_forma: Record<string, number>;
    comissao_por_profissional: Array<{ profissional_id: number; profissional_name: string; comissao: number; atendimentos: number }>;
    atendimentos: number; produtos: number; sinais: number;
  }>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const c = await api<typeof caixa>("GET", `/api/owner/caixa?data=${d}`);
      setCaixa(c);
    } catch (e) {
      setCaixa(null);
      setErro((e as Error).message || "Não foi possível carregar o caixa.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  if (carregando && !caixa) return <p style={{ color: "#57534C" }}>Carregando...</p>;
  if (!caixa && erro) {
    return (
      <div>
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={() => carregar(data)}>Tentar de novo</button>
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Caixa do dia</h1>
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {caixa && (
        <div>
          <div class="card" style={{ textAlign: "center", marginBottom: 12 }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 32, fontWeight: 700 }}>{formatBRL(caixa.total)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>
              {caixa.atendimentos} atendimentos · {caixa.produtos} vendas de produto
            </p>
          </div>
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Por forma de pagamento</h2>
          {Object.entries(caixa.por_forma).map(([forma, valor]) => (
            <div key={forma} class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span style={{ textTransform: "capitalize" }}>{forma}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</span>
            </div>
          ))}
          {caixa.sinais > 0 && (
            <div class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span>Sinais confirmados</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(caixa.sinais)}</span>
            </div>
          )}
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Comissão por profissional</h2>
          {caixa.comissao_por_profissional.length === 0 && <p style={{ color: "#57534C" }}>Nenhuma comissão neste dia.</p>}
          {caixa.comissao_por_profissional.map((c) => (
            <div key={c.profissional_id} class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>{c.profissional_name} · {c.atendimentos} {c.atendimentos === 1 ? "atendimento" : "atendimentos"}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(c.comissao)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}