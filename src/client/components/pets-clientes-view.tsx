/** Tela Pets e clientes — pets, tutores, vacinas e pacotes do tutor. */
import { useEffect, useState } from "preact/hooks";
import { api, type Pet, type Tutor, type Vacina, type VacinaAlerta } from "../api";
import { formatBRL, formatPhone, labelPorte } from "../lib/format";
import { formatDateInput } from "./date-input";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

type AbaLocal = "pets" | "tutores";

export function PetsClientesView(props: { onIrPlano?: () => void }) {
  const [aba, setAba] = useState<AbaLocal>("pets");
  const [pets, setPets] = useState<Pet[]>([]);
  const [tutores, setTutores] = useState<Tutor[]>([]);
  const [alertas, setAlertas] = useState<VacinaAlerta[]>([]);
  const [alertasTravados, setAlertasTravados] = useState(false);
  const [selecionadoPet, setSelecionadoPet] = useState<null | (Pet & { vacinas: Vacina[] })>(null);
  const [selecionadoTutor, setSelecionadoTutor] = useState<Tutor | null>(null);
  const [pacotesTutor, setPacotesTutor] = useState<Array<{ pacote_nome: string; creditos_restantes: number; valido_ate: string }>>([]);
  const [assinatura, setAssinatura] = useState<null | { banhos_mes: number; preco_mensal: number; inicio: string }>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronta, setPronta] = useState(false);
  const [mostrarPet, setMostrarPet] = useState(false);
  const [mostrarTutor, setMostrarTutor] = useState(false);
  const [editandoPet, setEditandoPet] = useState<number | null>(null);
  const [editandoTutor, setEditandoTutor] = useState<number | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [petForm, setPetForm] = useState({
    tutor_id: 0, name: "", especie: "cão", raca: "", porte: "M", peso: 0, observacoes: "",
  });
  const [tutorForm, setTutorForm] = useState({ name: "", phone: "", email: "" });
  const [vacinaForm, setVacinaForm] = useState({ nome: "", aplicada_em: "", proxima_dose: "" });

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const p = await api<{ pets: Pet[] }>("GET", "/api/owner/pets");
      setPets(p.pets);
      const t = await api<{ tutores: Tutor[] }>("GET", "/api/owner/tutores");
      setTutores(t.tutores);
      const vac = await api<{ lista: VacinaAlerta[]; bloqueado?: boolean }>("GET", "/api/retencao/vacinas");
      setAlertas(vac.lista);
      setAlertasTravados(Boolean(vac.bloqueado));
      setPronta(true);
    } catch (e) {
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar pets e clientes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  function resumoVacinas(petId: number): string {
    const doPet = alertas.filter((a) => a.pet_id === petId);
    if (doPet.length === 0) return "Vacinas em dia";
    const vencidas = doPet.filter((a) => a.vencida).length;
    if (vencidas > 0) return `${vencidas} vacina(s) vencida(s)`;
    return `${doPet.length} vacina(s) na janela`;
  }

  async function abrirPet(pet: Pet) {
    try {
      const d = await api<Pet & { vacinas: Vacina[] }>("GET", `/api/owner/pets/${pet.id}`);
      setSelecionadoPet(d);
      setSelecionadoTutor(null);
      setMostrarPet(false);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function abrirTutor(t: Tutor) {
    setSelecionadoTutor(t);
    setSelecionadoPet(null);
    setMostrarTutor(false);
    try {
      const p = await api<{ pacotes: typeof pacotesTutor }>("GET", `/api/owner/tutores/${t.id}/pacotes`);
      setPacotesTutor(p.pacotes);
      const s = await api<{ assinatura: typeof assinatura }>("GET", `/api/owner/tutores/${t.id}/assinatura`);
      setAssinatura(s.assinatura);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  function abrirNovoPet() {
    setEditandoPet(null);
    setPetForm({
      tutor_id: tutores[0]?.id ?? 0,
      name: "", especie: "cão", raca: "", porte: "M", peso: 0, observacoes: "",
    });
    setSelecionadoPet(null);
    setMostrarPet(true);
  }

  function abrirEditarPet() {
    if (!selecionadoPet) return;
    setEditandoPet(selecionadoPet.id);
    setPetForm({
      tutor_id: selecionadoPet.tutor_id,
      name: selecionadoPet.name,
      especie: selecionadoPet.especie || "cão",
      raca: selecionadoPet.raca || "",
      porte: selecionadoPet.porte || "M",
      peso: selecionadoPet.peso || 0,
      observacoes: selecionadoPet.observacoes || "",
    });
    setMostrarPet(true);
  }

  function abrirNovoTutor() {
    setEditandoTutor(null);
    setTutorForm({ name: "", phone: "", email: "" });
    setSelecionadoTutor(null);
    setMostrarTutor(true);
  }

  function abrirEditarTutor() {
    if (!selecionadoTutor) return;
    setEditandoTutor(selecionadoTutor.id);
    setTutorForm({
      name: selecionadoTutor.name,
      phone: selecionadoTutor.phone,
      email: selecionadoTutor.email || "",
    });
    setMostrarTutor(true);
  }

  async function salvarPet() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      if (!petForm.name.trim()) throw new Error("Informe o nome do pet.");
      if (!petForm.tutor_id) throw new Error("Escolha o tutor do pet.");
      if (editandoPet) {
        await api("PUT", `/api/owner/pets/${editandoPet}`, petForm);
        setOk("Pet atualizado.");
      } else {
        await api("POST", "/api/owner/pets", petForm);
        setOk("Pet cadastrado.");
      }
      setMostrarPet(false);
      setSelecionadoPet(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function salvarTutor() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      if (!tutorForm.name.trim() || !tutorForm.phone.trim()) {
        throw new Error("Informe nome e telefone do tutor.");
      }
      if (editandoTutor) {
        await api("PUT", `/api/owner/tutores/${editandoTutor}`, tutorForm);
        setOk("Tutor atualizado.");
      } else {
        await api("POST", "/api/owner/tutores", tutorForm);
        setOk("Tutor cadastrado.");
      }
      setMostrarTutor(false);
      setSelecionadoTutor(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function adicionarVacina() {
    if (!selecionadoPet) return;
    setErro("");
    setOk("");
    try {
      if (!vacinaForm.nome.trim()) throw new Error("Informe o nome da vacina.");
      await api("POST", `/api/owner/pets/${selecionadoPet.id}/vacinas`, vacinaForm);
      setOk("Vacina registrada.");
      setVacinaForm({ nome: "", aplicada_em: "", proxima_dose: "" });
      await abrirPet(selecionadoPet);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Carregando pets e clientes..." linhas={4} />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  return (
    <div>
      <ScreenHeader
        titulo="Pets e clientes"
        subtitulo="Fichas dos pets, tutores, vacinas e pacotes."
        acao={
          <button
            class="btn-primary"
            style={{ width: "auto", padding: "0 14px", height: 48 }}
            onClick={() => (aba === "pets" ? abrirNovoPet() : abrirNovoTutor())}
          >
            Novo
          </button>
        }
      />

      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button
          class="btn-secondary"
          style={{ background: aba === "pets" ? "var(--color-tint)" : undefined, borderColor: aba === "pets" ? "var(--color-brand)" : undefined }}
          onClick={() => { setAba("pets"); setSelecionadoTutor(null); setMostrarTutor(false); }}
        >
          Pets
        </button>
        <button
          class="btn-secondary"
          style={{ background: aba === "tutores" ? "var(--color-tint)" : undefined, borderColor: aba === "tutores" ? "var(--color-brand)" : undefined }}
          onClick={() => { setAba("tutores"); setSelecionadoPet(null); setMostrarPet(false); }}
        >
          Tutores
        </button>
      </div>

      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {aba === "pets" && (
        <>
          {mostrarPet && (
            <div class="card" style={{ marginBottom: 16 }}>
              <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{editandoPet ? "Editar pet" : "Novo pet"}</p>
              <label class="label" htmlFor="pet-tutor">Tutor</label>
              <select id="pet-tutor" class="field" value={petForm.tutor_id} onChange={(e) => setPetForm({ ...petForm, tutor_id: Number((e.target as HTMLSelectElement).value) })}>
                <option value={0}>Escolha o tutor</option>
                {tutores.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <div style={{ marginTop: 12 }}>
                <label class="label" htmlFor="pet-nome">Nome do pet</label>
                <input id="pet-nome" class="field" value={petForm.name} onInput={(e) => setPetForm({ ...petForm, name: (e.target as HTMLInputElement).value })} />
              </div>
              <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
                <div style={{ flex: 1 }}>
                  <label class="label" htmlFor="pet-esp">Espécie</label>
                  <input id="pet-esp" class="field" value={petForm.especie} onInput={(e) => setPetForm({ ...petForm, especie: (e.target as HTMLInputElement).value })} />
                </div>
                <div style={{ flex: 1 }}>
                  <label class="label" htmlFor="pet-raca">Raça</label>
                  <input id="pet-raca" class="field" value={petForm.raca} onInput={(e) => setPetForm({ ...petForm, raca: (e.target as HTMLInputElement).value })} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
                <div style={{ flex: 1 }}>
                  <label class="label" htmlFor="pet-porte">Porte</label>
                  <select id="pet-porte" class="field" value={petForm.porte} onChange={(e) => setPetForm({ ...petForm, porte: (e.target as HTMLSelectElement).value })}>
                    <option value="P">Pequeno</option>
                    <option value="M">Médio</option>
                    <option value="G">Grande</option>
                  </select>
                </div>
                <div style={{ flex: 1 }}>
                  <label class="label" htmlFor="pet-peso">Peso (kg)</label>
                  <input id="pet-peso" class="field" type="number" min={0} step="0.1" value={petForm.peso} onInput={(e) => setPetForm({ ...petForm, peso: Number((e.target as HTMLInputElement).value) })} />
                </div>
              </div>
              <div style={{ marginTop: 12 }}>
                <label class="label" htmlFor="pet-obs">Observações</label>
                <textarea id="pet-obs" class="field" value={petForm.observacoes} onInput={(e) => setPetForm({ ...petForm, observacoes: (e.target as HTMLTextAreaElement).value })} />
              </div>
              <div class="touch-row">
                <button class="btn-primary" style={{ flex: 1 }} disabled={salvando} onClick={salvarPet}>
                  {salvando ? "Salvando..." : "Salvar"}
                </button>
                <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setMostrarPet(false)}>Cancelar</button>
              </div>
            </div>
          )}

          {pets.length === 0 && !mostrarPet && (
            <EmptyState
              titulo="Nenhum pet cadastrado"
              texto={tutores.length === 0
                ? "Cadastre primeiro o tutor e depois o pet com porte e vacinas."
                : "Cadastre o pet do tutor para montar a ficha e acompanhar as vacinas."}
              acao={tutores.length === 0 ? "Cadastrar tutor" : "Cadastrar pet"}
              onAcao={() => {
                if (tutores.length === 0) { setAba("tutores"); abrirNovoTutor(); }
                else abrirNovoPet();
              }}
            />
          )}

          {pets.map((p) => {
            const temAlerta = alertas.some((a) => a.pet_id === p.id);
            return (
              <button
                key={p.id}
                class="card"
                style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
                onClick={() => abrirPet(p)}
              >
                <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
                <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
                  {p.tutor_name} · {labelPorte(p.porte)}
                  {p.raca ? ` · ${p.raca}` : ""}
                </p>
                {!alertasTravados && <span
                  class="pill"
                  style={{
                    marginTop: 8,
                    background: temAlerta ? "var(--color-warn-bg)" : "var(--color-success-bg)",
                    color: temAlerta ? "var(--color-warn-text)" : "var(--color-success-text)",
                  }}
                >
                  {resumoVacinas(p.id)}
                </span>}
              </button>
            );
          })}

          {selecionadoPet && !mostrarPet && (
            <div class="card" style={{ marginTop: 8 }}>
              <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{selecionadoPet.name}</p>
              <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
                Tutor {selecionadoPet.tutor_name} · {selecionadoPet.tutor_phone}
              </p>
              <p style={{ margin: "4px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
                {selecionadoPet.especie} · porte {selecionadoPet.porte}
                {selecionadoPet.peso > 0 ? ` · ${selecionadoPet.peso} kg` : ""}
              </p>
              {selecionadoPet.observacoes && (
                <p style={{ margin: "8px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{selecionadoPet.observacoes}</p>
              )}
              <button class="btn-secondary" style={{ marginTop: 12 }} onClick={abrirEditarPet}>Editar pet</button>

              <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Vacinas</h3>
              {alertasTravados && (
                <p style={{ margin: "0 0 8px", color: "var(--color-text-muted)", fontSize: 13, lineHeight: 1.4 }}>
                  A carteira fica sempre aqui. O aviso de vacina vencendo é do plano pago.{" "}
                  {props.onIrPlano && (
                    <button class="link-inline" onClick={props.onIrPlano}>Ver plano</button>
                  )}
                </p>
              )}
              {selecionadoPet.vacinas.length === 0 && (
                <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>Nenhuma vacina registrada.</p>
              )}
              {selecionadoPet.vacinas.map((v) => (
                <p key={v.id} style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
                  {v.nome}
                  {v.aplicada_em ? ` · aplicada ${formatDateInput(v.aplicada_em)}` : ""}
                  {v.proxima_dose ? ` · próxima ${formatDateInput(v.proxima_dose)}` : ""}
                </p>
              ))}
              <div style={{ marginTop: 12 }}>
                <label class="label" htmlFor="vac-nome">Nova vacina</label>
                <input id="vac-nome" class="field" placeholder="Ex.: V10" value={vacinaForm.nome} onInput={(e) => setVacinaForm({ ...vacinaForm, nome: (e.target as HTMLInputElement).value })} />
                <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
                  <div style={{ flex: 1 }}>
                    <label class="label" htmlFor="vac-apl">Aplicada em (AAAA-MM-DD)</label>
                    <input id="vac-apl" class="field" placeholder="2026-01-15" value={vacinaForm.aplicada_em} onInput={(e) => setVacinaForm({ ...vacinaForm, aplicada_em: (e.target as HTMLInputElement).value })} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label class="label" htmlFor="vac-prox">Próxima dose</label>
                    <input id="vac-prox" class="field" placeholder="2027-01-15" value={vacinaForm.proxima_dose} onInput={(e) => setVacinaForm({ ...vacinaForm, proxima_dose: (e.target as HTMLInputElement).value })} />
                  </div>
                </div>
                <button class="btn-secondary" style={{ marginTop: 12 }} onClick={adicionarVacina}>Registrar vacina</button>
              </div>
              <button class="btn-ghost" onClick={() => setSelecionadoPet(null)}>Fechar</button>
            </div>
          )}
        </>
      )}

      {aba === "tutores" && (
        <>
          {mostrarTutor && (
            <div class="card" style={{ marginBottom: 16 }}>
              <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{editandoTutor ? "Editar tutor" : "Novo tutor"}</p>
              <label class="label" htmlFor="tut-nome">Nome</label>
              <input id="tut-nome" class="field" value={tutorForm.name} onInput={(e) => setTutorForm({ ...tutorForm, name: (e.target as HTMLInputElement).value })} />
              <div style={{ marginTop: 12 }}>
                <label class="label" htmlFor="tut-tel">Telefone</label>
                <input
                  id="tut-tel" class="field" inputMode="tel" placeholder="(00) 00000-0000"
                  value={tutorForm.phone}
                  onInput={(e) => setTutorForm({ ...tutorForm, phone: formatPhone((e.target as HTMLInputElement).value) })}
                />
              </div>
              <div style={{ marginTop: 12 }}>
                <label class="label" htmlFor="tut-email">E-mail</label>
                <input id="tut-email" class="field" inputMode="email" value={tutorForm.email} onInput={(e) => setTutorForm({ ...tutorForm, email: (e.target as HTMLInputElement).value })} />
              </div>
              <div class="touch-row">
                <button class="btn-primary" style={{ flex: 1 }} disabled={salvando} onClick={salvarTutor}>
                  {salvando ? "Salvando..." : "Salvar"}
                </button>
                <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setMostrarTutor(false)}>Cancelar</button>
              </div>
            </div>
          )}

          {tutores.length === 0 && !mostrarTutor && (
            <EmptyState
              titulo="Nenhum tutor ainda"
              texto="Cadastre o dono do pet com nome e telefone. Depois fica fácil chamar no WhatsApp e vender pacote."
              acao="Cadastrar tutor"
              onAcao={abrirNovoTutor}
            />
          )}

          {tutores.map((t) => (
            <button
              key={t.id}
              class="card"
              style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
              onClick={() => abrirTutor(t)}
            >
              <p style={{ margin: 0, fontWeight: 600 }}>{t.name}</p>
              <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>{t.phone}</p>
              {t.assinante === 1 && (
                <span class="pill" style={{ background: "var(--color-success-bg)", color: "var(--color-success-text)", marginTop: 8 }}>Assinante</span>
              )}
            </button>
          ))}

          {selecionadoTutor && !mostrarTutor && (
            <div class="card" style={{ marginTop: 8 }}>
              <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{selecionadoTutor.name}</p>
              <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>{selecionadoTutor.phone}</p>
              {selecionadoTutor.email && (
                <p style={{ margin: "4px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{selecionadoTutor.email}</p>
              )}
              <button class="btn-secondary" style={{ marginTop: 12 }} onClick={abrirEditarTutor}>Editar tutor</button>
              <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Pacotes de banho</h3>
              {pacotesTutor.length === 0 && <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>Nenhum pacote comprado.</p>}
              {pacotesTutor.map((p, i) => (
                <p key={i} style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
                  {p.pacote_nome} · {p.creditos_restantes} banhos · válido até {formatDateInput(p.valido_ate)}
                </p>
              ))}
              <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Assinatura</h3>
              {assinatura ? (
                <p style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
                  {assinatura.banhos_mes === 0 ? "Ilimitada" : `${assinatura.banhos_mes} banhos/mês`} · {formatBRL(assinatura.preco_mensal)}/mês · desde {formatDateInput(assinatura.inicio)}
                </p>
              ) : (
                <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>Sem assinatura ativa.</p>
              )}
              <button class="btn-ghost" onClick={() => setSelecionadoTutor(null)}>Fechar</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
