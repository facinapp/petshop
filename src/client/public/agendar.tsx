/** Agenda pública em 3 passos: serviço, horário, tutor e pet. */
import { useEffect, useState } from "preact/hooks";
import { api, type Servico, type Profissional, type Agendamento } from "../api";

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

interface Slot {
  hora: string;
  vagas_restantes: number;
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
  const [profissionalDoSlot, setProfissionalDoSlot] = useState(0);
  const [data, setData] = useState("");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [hora, setHora] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [email, setEmail] = useState("");
  const [petNome, setPetNome] = useState("");
  const [petEspecie, setPetEspecie] = useState("cao");
  const [petRaca, setPetRaca] = useState("");
  const [petPorte, setPetPorte] = useState<"P" | "M" | "G">("M");
  const [petPeso, setPetPeso] = useState("");
  const [petObs, setPetObs] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [termo, setTermo] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [sucesso, setSucesso] = useState<null | {
    identifier: string; lista_espera: boolean; credito_origem: string;
    total: number; sinal_valor: number; pix_payload: string; booking: Agendamento | null;
  }>(null);

  const tenantQs = tenantParam ? `?tenant=${encodeURIComponent(tenantParam)}` : "";

  useEffect(() => {
    api<{ servicos: Servico[] }>("GET", `/api/public/servicos${tenantQs}`)
      .then((d) => setServicos(d.servicos))
      .catch((e) => setErro(e.message));
    api<{ profissionais: Profissional[] }>("GET", `/api/public/profissionais${tenantQs}`)
      .then((d) => setProfissionais(d.profissionais))
      .catch(() => {});
  }, []);

  async function buscarHorarios(serv: number, prof: number, dataBR: string) {
    const iso = parseDateBR(dataBR);
    if (!iso) return;
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ horarios: Slot[] }>(
        "GET",
        `/api/public/disponibilidade?servico_id=${serv}&profissional_id=${prof}&data=${iso}${tenantParam ? `&tenant=${encodeURIComponent(tenantParam)}` : ""}`,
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

  function precoPorte(s: Servico, porte: "P" | "M" | "G"): number {
    if (porte === "P") return s.preco_p;
    if (porte === "G") return s.preco_g;
    return s.preco_m;
  }

  async function confirmar() {
    setErro("");
    setCarregando(true);
    try {
      const iso = parseDateBR(data);
      if (!iso) throw new Error("Data inválida.");
      const profId = profissionalId > 0 ? profissionalId : profissionalDoSlot;
      const d = await api<{
        identifier: string; lista_espera: boolean; credito_origem: string;
        total: number; sinal_valor: number; pix_payload: string; booking: Agendamento | null;
      }>("POST", "/api/public/agendamentos", {
        nome,
        telefone,
        email: email.trim() || undefined,
        pet_nome: petNome,
        pet_especie: petEspecie,
        pet_raca: petRaca,
        pet_porte: petPorte,
        pet_peso: petPeso ? Number(petPeso) : undefined,
        pet_observacoes: petObs || undefined,
        servico_id: servicoId,
        profissional_id: profId,
        data: iso,
        hora,
        observacoes,
        termo_aceito: termo,
      });
      setSucesso(d);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  const servico = servicos.find((s) => s.id === servicoId);
  const profissional = profissionais.find((p) => p.id === (profissionalId || profissionalDoSlot));
  const voltaHref = tenantParam ? `/p/${encodeURIComponent(tenantParam)}` : "/";

  if (sucesso) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
        <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 8px" }}>facin</p>
        <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>
          {sucesso.lista_espera ? "Você entrou na lista de espera" : "Horário marcado"}
        </h1>
        <p style={{ color: "#4A4640", fontSize: 17 }}>
          {sucesso.lista_espera
            ? "Quando abrir vaga, a loja avisa pelo WhatsApp."
            : "Seu horário está reservado. A loja confirma pelo WhatsApp."}
        </p>
        <div class="card" style={{ marginTop: 20 }}>
          <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>Seu código</p>
          <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 700 }}>{sucesso.identifier}</p>
          {sucesso.booking && (
            <p style={{ margin: "12px 0 0", color: "#4A4640" }}>
              {sucesso.booking.pet_name} · {sucesso.booking.servico_name} com {sucesso.booking.profissional_name},{" "}
              {formatISODateBR(sucesso.booking.scheduled_date)} às {sucesso.booking.start_time}
            </p>
          )}
          <p style={{ margin: "8px 0 0", color: "#4A4640" }}>
            {sucesso.credito_origem === "pacote" && "Pago com pacote de banhos."}
            {sucesso.credito_origem === "assinatura" && "Pago com assinatura de banhos."}
            {sucesso.credito_origem === "avulso" && `Total: ${formatBRL(sucesso.total)} — pague na loja.`}
          </p>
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
        <a href={`/agendar${tenantQs}`} class="btn-primary" style={{ textDecoration: "none", marginTop: 20 }}>
          Agendar outro horário
        </a>
        <p style={{ marginTop: 16, textAlign: "center" }}>
          <a href={voltaHref} style={{ color: "#12663D" }}>Voltar para a loja</a>
        </p>
      </div>
    );
  }

  const precoEstimado = servico ? precoPorte(servico, petPorte) : 0;

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 4px" }}>facin</p>
      <h1 style={{ fontSize: 28, margin: "0 0 4px" }}>Agendar banho ou tosa</h1>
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
          {servicos.map((s) => (
            <button
              key={s.id}
              class="card"
              style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
              onClick={() => escolherServico(s.id)}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{s.name}</p>
                  {s.description && (
                    <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{s.description}</p>
                  )}
                  <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>{s.duration} min</p>
                </div>
                <div style={{ textAlign: "right" }}>
                  <p style={{ margin: 0, color: "#57534C", fontSize: 12 }}>a partir de</p>
                  <p class="font-mono" style={{ margin: "2px 0 0", fontWeight: 700 }}>{formatBRL(s.preco_a_partir)}</p>
                </div>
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
              {servico.duration} min · a partir de {formatBRL(servico.preco_a_partir)}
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
              setProfissionalDoSlot(0);
              setHora("");
              if (data) buscarHorarios(servicoId, id, data);
            }}
          >
            <option value={0}>Qualquer profissional</option>
            {profissionais.map((p) => (
              <option key={p.id} value={p.id}>{p.name}{p.title ? ` — ${p.title}` : ""}</option>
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
                setProfissionalDoSlot(0);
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
                    onClick={() => {
                      setHora(s.hora);
                      if (profissionalId === 0 && s.profissionais.length > 0) {
                        setProfissionalDoSlot(s.profissionais[0].id);
                      }
                    }}
                  >
                    {s.hora}
                    <span style={{ display: "block", fontSize: 11, fontWeight: 400, color: "#57534C" }}>
                      {s.vagas_restantes} {s.vagas_restantes === 1 ? "vaga" : "vagas"}
                    </span>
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
            <p style={{ margin: 0, fontWeight: 600 }}>
              {servico.name}{profissional ? ` com ${profissional.name}` : ""}
            </p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {formatISODateBR(parseDateBR(data) ?? "")} às {hora}
              {precoEstimado > 0 ? ` · estimado ${formatBRL(precoEstimado)} (porte ${petPorte})` : ""}
            </p>
            <button
              style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
              onClick={() => setPasso(2)}
            >
              Trocar o horário
            </button>
          </div>

          <h2 style={{ fontSize: 18, margin: "0 0 12px" }}>Pet</h2>
          <label class="label" htmlFor="pet-nome">Nome do pet</label>
          <input
            id="pet-nome"
            class="field"
            placeholder="Nome do pet"
            value={petNome}
            onInput={(e) => setPetNome((e.target as HTMLInputElement).value)}
          />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="pet-especie">Espécie</label>
            <select
              id="pet-especie"
              class="field"
              value={petEspecie}
              onChange={(e) => setPetEspecie((e.target as HTMLSelectElement).value)}
            >
              <option value="cao">Cão</option>
              <option value="gato">Gato</option>
              <option value="outro">Outro</option>
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="pet-raca">Raça (opcional)</label>
            <input
              id="pet-raca"
              class="field"
              placeholder="Ex.: SRD, Poodle"
              value={petRaca}
              onInput={(e) => setPetRaca((e.target as HTMLInputElement).value)}
            />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="pet-porte">Porte</label>
            <select
              id="pet-porte"
              class="field"
              value={petPorte}
              onChange={(e) => setPetPorte((e.target as HTMLSelectElement).value as "P" | "M" | "G")}
            >
              <option value="P">Pequeno (P)</option>
              <option value="M">Médio (M)</option>
              <option value="G">Grande (G)</option>
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="pet-peso">Peso em kg (opcional)</label>
            <input
              id="pet-peso"
              class="field"
              inputMode="decimal"
              placeholder="Ex.: 8,5"
              value={petPeso}
              onInput={(e) => setPetPeso((e.target as HTMLInputElement).value)}
            />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="pet-obs">Observações do pet (opcional)</label>
            <input
              id="pet-obs"
              class="field"
              placeholder="Pelagem sensível, medo de secador, etc."
              value={petObs}
              onInput={(e) => setPetObs((e.target as HTMLInputElement).value)}
            />
          </div>

          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Tutor</h2>
          <label class="label" htmlFor="nome">Seu nome</label>
          <input
            id="nome"
            class="field"
            placeholder="Nome completo"
            value={nome}
            onInput={(e) => setNome((e.target as HTMLInputElement).value)}
          />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="telefone">Telefone com DDD</label>
            <input
              id="telefone"
              class="field"
              inputMode="tel"
              placeholder="(00) 00000-0000"
              value={telefone}
              onInput={(e) => setTelefone(formatPhone((e.target as HTMLInputElement).value))}
            />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="email">E-mail (opcional)</label>
            <input
              id="email"
              class="field"
              inputMode="email"
              placeholder="voce@exemplo.com"
              value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
            />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="obs">Observações gerais (opcional)</label>
            <input
              id="obs"
              class="field"
              placeholder="Pedido extra, melhor horário para buscar, etc."
              value={observacoes}
              onInput={(e) => setObservacoes((e.target as HTMLInputElement).value)}
            />
          </div>

          <label style={{ display: "flex", gap: 10, marginTop: 20, alignItems: "flex-start", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={termo}
              onChange={(e) => setTermo((e.target as HTMLInputElement).checked)}
              style={{ width: 20, height: 20, marginTop: 2, accentColor: "#12663D" }}
            />
            <span style={{ fontSize: 14, color: "#4A4640" }}>
              Li e aceito o termo de cuidado com o pet: informo alergias, comportamento e condições de saúde
              relevantes para o banho e tosa.
            </span>
          </label>

          <button
            class="btn-primary"
            style={{ marginTop: 20 }}
            disabled={carregando || !termo || !petNome.trim() || !nome.trim() || telefone.replace(/\D/g, "").length < 10}
            onClick={confirmar}
          >
            {carregando ? "Confirmando..." : "Confirmar agendamento"}
          </button>
        </div>
      )}

      <p style={{ marginTop: 24, textAlign: "center", color: "#57534C", fontSize: 14 }}>
        <a href={voltaHref} style={{ color: "#12663D" }}>Voltar para a loja</a>
      </p>
    </div>
  );
}