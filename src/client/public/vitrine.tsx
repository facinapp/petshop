/** Página pública de um pet shop — /p/<slug>. Um link por empresa. */
import { useEffect, useState } from "preact/hooks";
import { api, type Servico, type Profissional } from "../api";
import { MarcaFacin, type MarcaPublica } from "../components/ui/marca-facin";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function Vitrine() {
  const slug = window.location.pathname.split("/p/")[1]?.split("/")[0] ?? "";
  const [nome, setNome] = useState("");
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [marca, setMarca] = useState<MarcaPublica | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    if (!slug) {
      setErro("Endereço do pet shop inválido.");
      setCarregando(false);
      return;
    }
    setErro("");
    setCarregando(true);
    const qs = `?tenant=${encodeURIComponent(slug)}`;
    try {
      const loja = await api<{ nome: string } & MarcaPublica>("GET", `/api/public/loja${qs}`);
      setNome(loja.nome || slug);
      setMarca(loja);
      const svc = await api<{ servicos: Servico[] }>("GET", `/api/public/servicos${qs}`);
      setServicos(svc.servicos);
      const prof = await api<{ profissionais: Profissional[] }>("GET", `/api/public/profissionais${qs}`);
      setProfissionais(prof.profissionais);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar este pet shop.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [slug]);

  if (carregando && servicos.length === 0 && !erro) {
    return <p style={{ padding: 20, color: "#57534C" }}>Carregando...</p>;
  }

  if (erro && servicos.length === 0) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={carregar}>Tentar de novo</button>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      <header style={{ padding: "24px 0 8px" }}>
        {marca?.marca_facin && (
          <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D", letterSpacing: "-0.02em" }}>facin</p>
        )}
        <h1 style={{ margin: "12px 0 8px", fontSize: 32, lineHeight: 1.15, letterSpacing: "-0.02em" }}>
          {nome || "Pet shop"}
        </h1>
        <p style={{ margin: 0, color: "#4A4640", fontSize: 17 }}>
          Escolha o serviço, o profissional e o horário do seu pet.
        </p>
      </header>

      <a href={`/agendar?tenant=${encodeURIComponent(slug)}`} class="btn-primary" style={{ textDecoration: "none", margin: "20px 0" }}>
        Agendar banho ou tosa
      </a>

      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}

      <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Serviços</h2>
      {servicos.length === 0 && <p style={{ color: "#57534C" }}>Nenhum serviço cadastrado ainda.</p>}
      {servicos.map((s) => (
        <div key={s.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{s.name}</p>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{s.description}</p>
              <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
                {s.duration} min · a partir de {formatBRL(s.preco_a_partir ?? s.preco_p)}
              </p>
            </div>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>
              {formatBRL(s.preco_a_partir ?? s.preco_p)}
            </p>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Profissionais</h2>
      {profissionais.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{p.title}</p>
        </div>
      ))}

      <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid #D4CEC2", color: "#57534C", fontSize: 14 }}>
        <MarcaFacin marca={marca} style={{ textAlign: "left", marginBottom: 8 }} />
        <p style={{ margin: 0 }}>
          <a href="/privacidade" style={{ color: "#12663D" }}>Política de Privacidade</a>
        </p>
      </footer>
    </div>
  );
}
