/** Tela Serviços — CRUD de banhos, tosas e combos. */
import { useEffect, useState } from "preact/hooks";
import { api, type Servico } from "../api";
import { formatBRL } from "../lib/format";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

const vazio = {
  name: "", description: "", duration: 60,
  preco_p: 0, preco_m: 0, preco_g: 0, color: "#12663D", category: "banho",
};

export function ServicosView() {
  const [lista, setLista] = useState<Servico[]>([]);
  const [form, setForm] = useState({ ...vazio });
  const [editando, setEditando] = useState<number | null>(null);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronta, setPronta] = useState(false);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ servicos: Servico[] }>("GET", "/api/owner/servicos");
      setLista(d.servicos);
      setPronta(true);
    } catch (e) {
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar os serviços.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  function abrirNovo() {
    setEditando(null);
    setForm({ ...vazio });
    setMostrarForm(true);
    setOk("");
    setErro("");
  }

  function abrirEditar(s: Servico) {
    setEditando(s.id);
    setForm({
      name: s.name,
      description: s.description || "",
      duration: s.duration,
      preco_p: s.preco_p,
      preco_m: s.preco_m,
      preco_g: s.preco_g,
      color: s.color || "#12663D",
      category: s.category || "banho",
    });
    setMostrarForm(true);
    setOk("");
    setErro("");
  }

  async function salvar() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      if (!form.name.trim()) throw new Error("Informe o nome do serviço.");
      if (editando) {
        await api("PUT", `/api/owner/servicos/${editando}`, form);
        setOk("Serviço atualizado.");
      } else {
        await api("POST", "/api/owner/servicos", form);
        setOk("Serviço criado.");
      }
      setMostrarForm(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function remover(id: number) {
    setErro("");
    setOk("");
    try {
      await api("DELETE", `/api/owner/servicos/${id}`);
      setOk("Serviço removido.");
      if (editando === id) setMostrarForm(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Carregando serviços..." />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  return (
    <div>
      <ScreenHeader
        titulo="Serviços"
        subtitulo="Banhos, tosas e combos com preço por porte."
        acao={
          <button class="btn-primary" style={{ width: "auto", padding: "0 14px", height: 48 }} onClick={abrirNovo}>
            Novo
          </button>
        }
      />
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {mostrarForm && (
        <div class="card" style={{ marginBottom: 16 }}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{editando ? "Editar serviço" : "Novo serviço"}</p>
          <label class="label" htmlFor="svc-nome">Nome</label>
          <input id="svc-nome" class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="svc-desc">Descrição</label>
            <input id="svc-desc" class="field" value={form.description} onInput={(e) => setForm({ ...form, description: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="svc-dur">Duração (min)</label>
              <input id="svc-dur" class="field" type="number" min={15} value={form.duration} onInput={(e) => setForm({ ...form, duration: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="svc-cat">Categoria</label>
              <select id="svc-cat" class="field" value={form.category} onChange={(e) => setForm({ ...form, category: (e.target as HTMLSelectElement).value })}>
                <option value="banho">Banho</option>
                <option value="tosa">Tosa</option>
                <option value="combo">Combo</option>
                <option value="outro">Outro</option>
              </select>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="svc-p">Preço P</label>
              <input id="svc-p" class="field" type="number" min={0} step="0.01" value={form.preco_p} onInput={(e) => setForm({ ...form, preco_p: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="svc-m">Preço M</label>
              <input id="svc-m" class="field" type="number" min={0} step="0.01" value={form.preco_m} onInput={(e) => setForm({ ...form, preco_m: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="svc-g">Preço G</label>
              <input id="svc-g" class="field" type="number" min={0} step="0.01" value={form.preco_g} onInput={(e) => setForm({ ...form, preco_g: Number((e.target as HTMLInputElement).value) })} />
            </div>
          </div>
          <div class="touch-row">
            <button class="btn-primary" style={{ flex: 1 }} disabled={salvando} onClick={salvar}>
              {salvando ? "Salvando..." : "Salvar"}
            </button>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setMostrarForm(false)}>Cancelar</button>
          </div>
          {editando && (
            <button class="btn-ghost" style={{ color: "var(--color-error-text)" }} onClick={() => remover(editando)}>
              Remover serviço
            </button>
          )}
        </div>
      )}

      {lista.length === 0 && !mostrarForm && (
        <EmptyState
          titulo="Nenhum serviço ainda"
          texto="Cadastre banho, tosa ou combo com preço por porte. Assim a agenda e a página da loja ficam prontas."
          acao="Cadastrar serviço"
          onAcao={abrirNovo}
        />
      )}

      {lista.map((s) => (
        <button
          key={s.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
          onClick={() => abrirEditar(s)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{s.name}</p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
            {s.duration} min · a partir de {formatBRL(Math.min(s.preco_p, s.preco_m, s.preco_g))}
          </p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-secondary)", fontSize: 13 }}>
            P {formatBRL(s.preco_p)} · M {formatBRL(s.preco_m)} · G {formatBRL(s.preco_g)}
          </p>
        </button>
      ))}
    </div>
  );
}
