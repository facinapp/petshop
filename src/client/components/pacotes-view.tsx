/** Tela Pacotes — CRUD de pacotes de banho. */
import { useEffect, useState } from "preact/hooks";
import { api, type Pacote } from "../api";
import { formatBRL } from "../lib/format";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

const vazio = { nome: "", banhos_inclusos: 4, preco: 0, validade_dias: 30, ativo: 1 };

export function PacotesView() {
  const [lista, setLista] = useState<Pacote[]>([]);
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
      const d = await api<{ pacotes: Pacote[] }>("GET", "/api/owner/pacotes");
      setLista(d.pacotes);
      setPronta(true);
    } catch (e) {
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar os pacotes.");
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

  function abrirEditar(p: Pacote) {
    setEditando(p.id);
    setForm({
      nome: p.nome,
      banhos_inclusos: p.banhos_inclusos,
      preco: p.preco,
      validade_dias: p.validade_dias,
      ativo: p.ativo,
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
      if (!form.nome.trim()) throw new Error("Informe o nome do pacote.");
      if (editando) {
        await api("PUT", `/api/owner/pacotes/${editando}`, form);
        setOk("Pacote atualizado.");
      } else {
        await api("POST", "/api/owner/pacotes", form);
        setOk("Pacote criado.");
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
      await api("DELETE", `/api/owner/pacotes/${id}`);
      setOk("Pacote removido.");
      if (editando === id) setMostrarForm(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Carregando pacotes..." />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  return (
    <div>
      <ScreenHeader
        titulo="Pacotes"
        subtitulo="Créditos de banho com validade e preço fechado."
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
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{editando ? "Editar pacote" : "Novo pacote"}</p>
          <label class="label" htmlFor="pac-nome">Nome</label>
          <input id="pac-nome" class="field" value={form.nome} onInput={(e) => setForm({ ...form, nome: (e.target as HTMLInputElement).value })} />
          <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="pac-banhos">Banhos inclusos</label>
              <input id="pac-banhos" class="field" type="number" min={1} value={form.banhos_inclusos} onInput={(e) => setForm({ ...form, banhos_inclusos: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="pac-preco">Preço (R$)</label>
              <input id="pac-preco" class="field" type="number" min={0} step="0.01" value={form.preco} onInput={(e) => setForm({ ...form, preco: Number((e.target as HTMLInputElement).value) })} />
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="pac-val">Validade (dias)</label>
            <input id="pac-val" class="field" type="number" min={1} value={form.validade_dias} onInput={(e) => setForm({ ...form, validade_dias: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, cursor: "pointer", minHeight: 48 }}>
            <input
              type="checkbox"
              checked={form.ativo === 1}
              onChange={(e) => setForm({ ...form, ativo: (e.target as HTMLInputElement).checked ? 1 : 0 })}
              style={{ width: 20, height: 20, accentColor: "var(--color-brand)" }}
            />
            <span style={{ fontWeight: 600 }}>Pacote ativo na loja</span>
          </label>
          <div class="touch-row">
            <button class="btn-primary" style={{ flex: 1 }} disabled={salvando} onClick={salvar}>
              {salvando ? "Salvando..." : "Salvar"}
            </button>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setMostrarForm(false)}>Cancelar</button>
          </div>
          {editando && (
            <button class="btn-ghost" style={{ color: "var(--color-error-text)" }} onClick={() => remover(editando)}>
              Remover pacote
            </button>
          )}
        </div>
      )}

      {lista.length === 0 && !mostrarForm && (
        <EmptyState
          titulo="Nenhum pacote ainda"
          texto="Crie um pacote com quantos banhos entram, o preço e a validade. O tutor compra e usa nos próximos atendimentos."
          acao="Cadastrar pacote"
          onAcao={abrirNovo}
        />
      )}

      {lista.map((p) => (
        <button
          key={p.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
          onClick={() => abrirEditar(p)}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{p.nome}</p>
            <span class="pill" style={{ background: p.ativo ? "var(--color-success-bg)" : "var(--color-subtle)", color: p.ativo ? "var(--color-success-text)" : "var(--color-text-muted)" }}>
              {p.ativo ? "Ativo" : "Inativo"}
            </span>
          </div>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
            {p.banhos_inclusos} banhos · {formatBRL(p.preco)} · {p.validade_dias} dias
          </p>
        </button>
      ))}
    </div>
  );
}
