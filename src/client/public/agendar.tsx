/** Agenda pública em 3 passos: serviço, horário, dados do tutor e do pet. */
import { useEffect, useState } from "preact/hooks";
import { api, type Servico, type Profissional, type Agendamento } from "../api";
import { MarcaFacin, type MarcaPublica } from "../components/ui/marca-facin";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatPhone(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 11);
  if (d.length === 0) return "";
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function formatDate(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 8);
  if (d.length === 0) return "";
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

function parseDateBR(value: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function formatISODateBR(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function precoServico(s: Servico, porte: string): number {
  const p = porte.toUpperCase();
  if (p === "P") return s.preco_p;
  if (p === "G") return s.preco_g;
  return s.preco_m;
}

interface Slot {
  hora: string;
  livres: number;
  profissionais: { id: number; name: string }[];
}

export function Agendar() {
  const params = new URLSearchParams(window.location.search);
  const tenantParam = params.get("tenant") ?? "";
  const [passo, setPasso] = useState(1);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [servicoId, setServicoId] = useState(0);
  const [profissionalId, setProfissionalId] = useState(0);
  const [data, setData] = useState("");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [hora, setHora] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [email, setEmail] = useState("");
  const [petNome, setPetNome] = useState("");
  const [petEspecie, setPetEspecie] = useState("cao");
  const [petRaca, setPetRaca] = useState("");
  const [petPorte, setPetPorte] = useState("M");
  const [petPeso, setPetPeso] = useState("");
  const [petObs, setPetObs] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [termo, setTermo] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [sucesso, setSucesso] = useState<null | {
    identifier: string; credito_origem: string;
    total: number; sinal_valor: number; pix_payload: string; booking: Agendamento | null;
  }>(null);
  const [cancelando, setCancelando] = useState(false);
  const [cancelado, setCancelado] = useState(false);
  const [meus, setMeus] = useState<Agendamento[] | null>(null);
  const [okCancel, setOkCancel] = useState("");
  const [listaErro, setListaErro] = useState(false);
  const [marca, setMarca] = useState<MarcaPublica | null>(null);

  const qs = tenantParam ? `?tenant=${encodeURIComponent(tenantParam)}` : "";

  useEffect(() => {
    setListaErro(false);
    api<{ servicos: Servico[] }>("GET", `/api/public/servicos${qs}`)
      .then((d) => setServicos(d.servicos))
      .catch((e) => { setErro(e.message); setListaErro(true); });
    api<MarcaPublica>("GET", `/api/public/loja${qs}`)
      .then(setMarca)
      .catch(() => {});
    api<{ profissionais: Profissional[] }>("GET", `/api/public/profissionais${qs}`)
      .then((d) => setProfissionais(d.profissionais))
      .catch(() => {});
  }, []);

  async function buscarHorarios(servico: number, profissional: number, dataBR: string) {
    const iso = parseDateBR(dataBR);
    if (!iso) return;
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ horarios: Slot[] }>(
        "GET",
        `/api/public/disponibilidade?servico_id=${servico}&profissional_id=${profissional}&data=${iso}${tenantParam ? `&tenant=${encodeURIComponent(tenantParam)}` : ""}`,
      );
      setSlots(d.horarios);
    } catch (e) {
      setErro((e as Error).message);
      setSlots([]);
    } finally {
      setCarregando(false);
    }
  }

  function escolherServico(id: number) {
    setServicoId(id);
    setHora("");
    setSlots([]);
    setPasso(2);
  }

  async function confirmar() {
    setErro("");
    setCarregando(true);
    try {
      const iso = parseDateBR(data);
      if (!iso) throw new Error("Data inválida.");
      const d = await api<{
        identifier: string; credito_origem: string;
        total: number; sinal_valor: number; pix_payload: string; booking: Agendamento | null;
      } & MarcaPublica>("POST", `/api/public/agendamentos${qs}`, {
        nome, telefone, email: email || undefined,
        pet_nome: petNome, pet_especie: petEspecie, pet_raca: petRaca,
        pet_porte: petPorte, pet_peso: petPeso ? Number(petPeso) : undefined,
        pet_observacoes: petObs, servico_id: servicoId, profissional_id: profissionalId,
        data: iso, hora, observacoes, termo_aceito: termo,
      });
      setSucesso(d);
      if (d.marca_facin !== undefined) setMarca({ marca_facin: d.marca_facin, marca_texto: d.marca_texto });
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  const servico = servicos.find((a) => a.id === servicoId);
  const profissional = profissionais.find((p) => p.id === profissionalId);
  const precoEstimado = servico ? precoServico(servico, petPorte || "M") : 0;

  async function verMeus() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ agendamentos: Agendamento[] }>(
        "GET",
        `/api/public/meus-agendamentos?telefone=${encodeURIComponent(telefone)}${tenantParam ? `&tenant=${encodeURIComponent(tenantParam)}` : ""}`,
      );
      setMeus(d.agendamentos);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function cancelarPublico(identifier: string) {
    setErro("");
    setCancelando(true);
    try {
      await api("POST", `/api/public/agendamentos/${encodeURIComponent(identifier)}/cancelar${qs}`, {
        telefone,
      });
      setCancelado(true);
      setOkCancel(identifier);
      if (meus) {
        setMeus(meus.map((a) => a.identifier === identifier ? { ...a, status: "cancelado" } : a));
      }
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCancelando(false);
    }
  }

  if (listaErro && servicos.length === 0) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
        {marca?.marca_facin && <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 8px" }}>facin</p>}
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro || "Não foi possível carregar os serviços."}
        </p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={() => window.location.reload()}>
          Tentar de novo
        </button>
      </div>
    );
  }

  if (sucesso) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
        {marca?.marca_facin && <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 8px" }}>facin</p>}
        <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>Horário marcado</h1>
        <p style={{ color: "#4A4640", fontSize: 17 }}>
          O horário do seu pet está reservado. O pet shop confirma por WhatsApp.
        </p>
        {erro && (
          <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
            {erro}
          </p>
        )}
        {okCancel && (
          <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>
            Agendamento {okCancel} cancelado.
          </p>
        )}
        <div class="card" style={{ marginTop: 20 }}>
          <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>Seu código</p>
          <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 700 }}>{sucesso.identifier}</p>
          {sucesso.booking && (
            <p style={{ margin: "12px 0 0", color: "#4A4640" }}>
              {sucesso.booking.servico_name} para {sucesso.booking.pet_name} com {sucesso.booking.profissional_name}, {formatISODateBR(sucesso.booking.scheduled_date)} às {sucesso.booking.start_time}
            </p>
          )}
          <p style={{ margin: "8px 0 0", color: "#4A4640" }}>
            {sucesso.credito_origem === "pacote" && "Pago com o seu pacote de banhos."}
            {sucesso.credito_origem === "assinatura" && "Pago com a sua assinatura mensal."}
            {sucesso.credito_origem === "avulso" && `Total: ${formatBRL(sucesso.total)}. Pague no pet shop.`}
          </p>
          {!cancelado && sucesso.booking && sucesso.booking.status !== "cancelado" && (
            <button
              class="btn-secondary"
              style={{ marginTop: 12 }}
              disabled={cancelando}
              onClick={() => cancelarPublico(sucesso.identifier)}
            >
              {cancelando ? "Cancelando..." : "Cancelar este agendamento"}
            </button>
          )}
        </div>
        {sucesso.pix_payload && (
          <div class="card" style={{ marginTop: 12 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>Sinal via Pix: {formatBRL(sucesso.sinal_valor)}</p>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              Copie o código e pague no aplicativo do seu banco.
            </p>
            <p class="font-mono" style={{ margin: "12px 0 0", fontSize: 12, wordBreak: "break-all", color: "#57534C" }}>
              {sucesso.pix_payload}
            </p>
            <button
              class="btn-secondary"
              style={{ marginTop: 12 }}
              onClick={() => navigator.clipboard?.writeText(sucesso.pix_payload)}
            >
              Copiar código Pix
            </button>
          </div>
        )}
        <button class="btn-secondary" style={{ marginTop: 16 }} onClick={verMeus} disabled={carregando}>
          {carregando ? "Buscando..." : "Ver meus agendamentos"}
        </button>
        {meus && (
          <div style={{ marginTop: 16 }}>
            <h2 style={{ fontSize: 18, margin: "0 0 12px" }}>Seus horários</h2>
            {meus.length === 0 && <p style={{ color: "#57534C" }}>Nenhum agendamento neste telefone.</p>}
            {meus.map((a) => (
              <div key={a.id} class="card" style={{ marginBottom: 12 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{a.identifier} · {a.pet_name}</p>
                <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
                  {a.servico_name} com {a.profissional_name}, {formatISODateBR(a.scheduled_date)} às {a.start_time}
                </p>
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>{a.status}</p>
                {(a.status === "agendado" || a.status === "confirmado") && (
                  <button
                    class="btn-secondary"
                    style={{ marginTop: 10, height: 44 }}
                    disabled={cancelando}
                    onClick={() => cancelarPublico(a.identifier)}
                  >
                    Cancelar
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <a href={`/agendar${qs}`} class="btn-primary" style={{ textDecoration: "none", marginTop: 20 }}>
          Agendar outro horário
        </a>
        <p style={{ marginTop: 16, textAlign: "center" }}>
          <a href={tenantParam ? `/p/${encodeURIComponent(tenantParam)}` : "/"} style={{ color: "#12663D" }}>Voltar</a>
        </p>
        <MarcaFacin marca={marca} style={{ marginTop: 24 }} />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      {marca?.marca_facin && <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 4px" }}>facin</p>}
      <h1 style={{ fontSize: 28, margin: "0 0 4px" }}>Agende o horário</h1>
      <p style={{ color: "#57534C", margin: "0 0 20px" }}>
        {passo === 1 && "1 Serviço"}
        {passo === 2 && "2 Horário"}
        {passo === 3 && "3 Tutor e pet"}
      </p>

      {erro && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro}
        </p>
      )}

      {passo === 1 && (
        <div>
          <p style={{ color: "#4A4640" }}>Qual serviço você quer?</p>
          {servicos.map((a) => (
            <button
              key={a.id}
              class="card"
              style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
              onClick={() => escolherServico(a.id)}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{a.name}</p>
                  <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{a.description}</p>
                  <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
                    {a.duration} min · P {formatBRL(a.preco_p)} · M {formatBRL(a.preco_m)} · G {formatBRL(a.preco_g)}
                  </p>
                </div>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>
                  a partir de {formatBRL(a.preco_a_partir ?? a.preco_p)}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {passo === 2 && servico && (
        <div>
          <div class="card" style={{ marginBottom: 16 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{servico.name}</p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {servico.duration} min · a partir de {formatBRL(servico.preco_a_partir ?? servico.preco_p)}
            </p>
            <button
              style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
              onClick={() => setPasso(1)}
            >
              Trocar de serviço
            </button>
          </div>

          <label class="label" htmlFor="profissional">Profissional</label>
          <select
            id="profissional"
            class="field"
            value={profissionalId}
            onChange={(e) => {
              const id = Number((e.target as HTMLSelectElement).value);
              setProfissionalId(id);
              setHora("");
              if (data) buscarHorarios(servicoId, id, data);
            }}
          >
            <option value={0}>Qualquer profissional</option>
            {profissionais.map((p) => (
              <option key={p.id} value={p.id}>{p.name} · {p.title}</option>
            ))}
          </select>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="data">Data</label>
            <input
              id="data"
              class="field"
              inputMode="numeric"
              placeholder="DD/MM/AAAA"
              value={data}
              onInput={(e) => {
                const v = formatDate((e.target as HTMLInputElement).value);
                setData(v);
                setHora("");
                if (v.length === 10) buscarHorarios(servicoId, profissionalId, v);
              }}
            />
          </div>

          {carregando && <p style={{ color: "#57534C" }}>Buscando horários...</p>}
          {slots.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <p class="label">Horários livres</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {slots.map((s) => (
                  <button
                    key={s.hora}
                    class="font-mono"
                    style={{
                      height: 52, minWidth: 88, borderRadius: 12, cursor: "pointer",
                      border: hora === s.hora ? "2px solid #12663D" : "1px solid #B5AEA0",
                      background: hora === s.hora ? "#E3F1EA" : "#FAF8F4",
                      fontWeight: 600, fontSize: 15,
                    }}
                    onClick={() => setHora(s.hora)}
                  >
                    {s.hora}
                  </button>
                ))}
              </div>
            </div>
          )}
          {data.length === 10 && !carregando && slots.length === 0 && (
            <p style={{ color: "#57534C" }}>Sem horário livre neste dia. Tente outra data.</p>
          )}

          <button
            class="btn-primary"
            style={{ marginTop: 20 }}
            disabled={!hora}
            onClick={() => setPasso(3)}
          >
            Continuar
          </button>
        </div>
      )}

      {passo === 3 && servico && (
        <div>
          <div class="card" style={{ marginBottom: 16 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{servico.name}{profissional ? ` com ${profissional.name}` : ""}</p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {formatISODateBR(parseDateBR(data) ?? "")} às {hora} · estimado {formatBRL(precoEstimado)}
            </p>
            <button
              style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
              onClick={() => setPasso(2)}
            >
              Trocar o horário
            </button>
          </div>

          <label class="label" htmlFor="nome">Nome do tutor</label>
          <input id="nome" class="field" placeholder="Nome completo" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="telefone">Telefone com DDD</label>
            <input
              id="telefone" class="field" inputMode="tel" placeholder="(00) 00000-0000"
              value={telefone}
              onInput={(e) => setTelefone(formatPhone((e.target as HTMLInputElement).value))}
            />
          </div>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="email">E-mail (opcional)</label>
            <input id="email" class="field" type="email" placeholder="seu@email.com" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          </div>

          <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Dados do pet</h2>

          <label class="label" htmlFor="pet-nome">Nome do pet</label>
          <input id="pet-nome" class="field" placeholder="Ex.: Thor" value={petNome} onInput={(e) => setPetNome((e.target as HTMLInputElement).value)} />

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="pet-especie">Espécie</label>
            <select id="pet-especie" class="field" value={petEspecie} onChange={(e) => setPetEspecie((e.target as HTMLSelectElement).value)}>
              <option value="cao">Cão</option>
              <option value="gato">Gato</option>
              <option value="outro">Outro</option>
            </select>
          </div>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="pet-raca">Raça (opcional)</label>
            <input id="pet-raca" class="field" placeholder="Ex.: Shih Tzu" value={petRaca} onInput={(e) => setPetRaca((e.target as HTMLInputElement).value)} />
          </div>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="pet-porte">Porte</label>
            <select id="pet-porte" class="field" value={petPorte} onChange={(e) => setPetPorte((e.target as HTMLSelectElement).value)}>
              <option value="P">P — até 10 kg</option>
              <option value="M">M — 10 a 25 kg</option>
              <option value="G">G — acima de 25 kg</option>
            </select>
          </div>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="pet-peso">Peso em kg (opcional)</label>
            <input id="pet-peso" class="field" inputMode="decimal" placeholder="Ex.: 12" value={petPeso} onInput={(e) => setPetPeso((e.target as HTMLInputElement).value)} />
          </div>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="pet-obs">Observações do pet (opcional)</label>
            <input id="pet-obs" class="field" placeholder="Alergia, medo de secador, comportamento" value={petObs} onInput={(e) => setPetObs((e.target as HTMLInputElement).value)} />
          </div>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="obs">Observações do atendimento (opcional)</label>
            <input id="obs" class="field" placeholder="Pedido especial para este horário" value={observacoes} onInput={(e) => setObservacoes((e.target as HTMLInputElement).value)} />
          </div>

          <label style={{ display: "flex", gap: 10, marginTop: 20, alignItems: "flex-start", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={termo}
              onChange={(e) => setTermo((e.target as HTMLInputElement).checked)}
              style={{ width: 20, height: 20, marginTop: 2, accentColor: "#12663D" }}
            />
            <span style={{ fontSize: 14, color: "#4A4640" }}>
              Li e aceito o termo: informo alergias, medo de secador e qualquer condição do pet antes do atendimento.
            </span>
          </label>

          <button class="btn-primary" style={{ marginTop: 20 }} disabled={carregando || !termo || !petNome} onClick={confirmar}>
            {carregando ? "Confirmando..." : "Confirmar agendamento"}
          </button>
        </div>
      )}

      <p style={{ marginTop: 24, textAlign: "center", color: "#57534C", fontSize: 14 }}>
        <a href={tenantParam ? `/p/${encodeURIComponent(tenantParam)}` : "/"} style={{ color: "#12663D" }}>Voltar</a>
      </p>
    </div>
  );
}
