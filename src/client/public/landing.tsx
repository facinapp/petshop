/** Landing do pet shop piloto — serviços, profissionais e entrada do agendamento. */
import { useEffect, useState } from "preact/hooks";
import { api, type Servico, type Profissional } from "../api";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function Landing() {
  const [nomeLoja, setNomeLoja] = useState("Pet Shop Piloto");
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [erro, setErro] = useState("");

  useEffect(() => {
    api<{ nome: string }>("GET", "/api/public/loja")
      .then((d) => setNomeLoja(d.nome || "Pet Shop Piloto"))
      .catch(() => {});
    api<{ servicos: Servico[] }>("GET", "/api/public/servicos")
      .then((d) => setServicos(d.servicos))
      .catch((e) => setErro(e.message));
    api<{ profissionais: Profissional[] }>("GET", "/api/public/profissionais")
      .then((d) => setProfissionais(d.profissionais))
      .catch(() => {});
  }, []);

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      <header style={{ padding: "24px 0 8px" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D", letterSpacing: "-0.02em" }}>facin</p>
        <h1 style={{ margin: "12px 0 8px", fontSize: 32, lineHeight: 1.15, letterSpacing: "-0.02em" }}>
          Banho e tosa com hora marcada
        </h1>
        <p style={{ margin: 0, color: "#4A4640", fontSize: 17 }}>
          {nomeLoja}. Escolha o serviço, o horário e os dados do pet. Tudo no celular, sem cadastro.
        </p>
      </header>

      <a href="/agendar" class="btn-primary" style={{ textDecoration: "none", margin: "20px 0" }}>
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
              {s.description && (
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{s.description}</p>
              )}
              <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
                {s.duration} min
              </p>
            </div>
            <div style={{ textAlign: "right" }}>
              <p style={{ margin: 0, color: "#57534C", fontSize: 12 }}>a partir de</p>
              <p class="font-mono" style={{ margin: "2px 0 0", fontWeight: 700, whiteSpace: "nowrap" }}>
                {formatBRL(s.preco_a_partir)}
              </p>
            </div>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Profissionais</h2>
      {profissionais.length === 0 && <p style={{ color: "#57534C" }}>Equipe em breve.</p>}
      {profissionais.map((prof) => (
        <div key={prof.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{prof.name}</p>
          {prof.title && (
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{prof.title}</p>
          )}
        </div>
      ))}

      <div class="card" style={{ marginTop: 28, background: "#E3F1EA", border: "none" }}>
        <p style={{ margin: 0, fontWeight: 600 }}>Preço visível antes de confirmar</p>
        <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 15 }}>
          O valor depende do porte do pet. Você vê o preço a partir na lista e confirma no agendamento.
        </p>
      </div>

      <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid #D4CEC2", color: "#57534C", fontSize: 14 }}>
        <p style={{ margin: 0 }}>
          petshop.facin.app é a plataforma de agendamento e gestão para pet shops.
        </p>
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade" style={{ color: "#12663D" }}>Política de Privacidade</a>
        </p>
      </footer>
    </div>
  );
}