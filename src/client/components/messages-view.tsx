/** Mensagens do dono — avisos para tutores, com link wa.me. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";

interface Mensagem {
  id: number;
  titulo: string;
  mensagem: string;
  enviar_apos: string;
  status: string;
  envios: number;
  enviados: number;
}

interface Envio {
  id: number;
  tutor_id: number;
  tutor_name: string;
  tutor_phone: string;
  status: string;
  mensagem: string;
  whatsapp_link: string;
}

export function MessagesView() {
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [aberta, setAberta] = useState<null | { id: number; titulo: string; envios: Envio[] }>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [carregandoLista, setCarregandoLista] = useState(true);
  const [pronta, setPronta] = useState(false);

  async function carregar() {
    setErro("");
    setCarregandoLista(true);
    try {
      const d = await api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens");
      setMensagens(d.mensagens);
      setPronta(true);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar as mensagens.");
      setPronta(false);
    } finally {
      setCarregandoLista(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criar() {
    setErro("");
    setOk("");
    setCarregando(true);
    try {
      await api("POST", "/api/mensagens", { titulo, mensagem: texto });
      setTitulo("");
      setTexto("");
      setOk("Mensagem criada.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function abrir(id: number, tituloMsg: string) {
    try {
      const d = await api<{ envios: Envio[] }>("GET", `/api/mensagens/${id}`);
      setAberta({ id, titulo: tituloMsg, envios: d.envios });
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(mensagemId: number, envioId: number) {
    try {
      await api("POST", `/api/mensagens/${mensagemId}/envios/${envioId}/enviado`);
      if (aberta) await abrir(mensagemId, aberta.titulo);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregandoLista && !pronta) return <p style={{ color: "#57534C" }}>Carregando...</p>;
  if (!pronta && erro) {
    return (
      <div>
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={carregar}>Tentar de novo</button>
      </div>
    );
  }

  return (
    <div>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {ok && <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>{ok}</p>}

      <h3 style={{ fontSize: 18, margin: "8px 0 12px" }}>Nova mensagem</h3>
      <p style={{ color: "#57534C", fontSize: 14, margin: "0 0 12px" }}>
        Use {"{nome}"} para o tutor e {"{pet}"} para o nome do pet. Você toca em Enviar no WhatsApp
        e a conversa abre no seu celular com o texto pronto.
      </p>
      <label class="label" htmlFor="msg-titulo">Título</label>
      <input id="msg-titulo" class="field" placeholder="Ex.: Promoção de banho" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="msg-texto">Mensagem</label>
        <textarea
          id="msg-texto" class="field" style={{ height: 104, padding: 12, resize: "vertical" }}
          placeholder="Oi, {nome}! O {pet} está com horário livre..."
          value={texto}
          onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)}
        />
      </div>
      <button class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || !titulo || !texto} onClick={criar}>
        {carregando ? "Criando..." : "Criar mensagem"}
      </button>

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Mensagens</h3>
      {mensagens.length === 0 && <p style={{ color: "#57534C" }}>Nenhuma mensagem ainda.</p>}
      {mensagens.map((m) => (
        <div key={m.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{m.titulo}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
            {m.enviados ?? 0} de {m.envios ?? 0} enviados
          </p>
          <button
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
            onClick={() => abrir(m.id, m.titulo)}
          >
            Ver envios
          </button>
        </div>
      ))}

      {aberta && (
        <div class="card" style={{ marginTop: 16 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{aberta.titulo}</p>
          {aberta.envios.map((env) => (
            <div key={env.id} style={{ borderTop: "1px solid #D4CEC2", padding: "12px 0" }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{env.tutor_name}</p>
              <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>{env.mensagem}</p>
              {env.status === "enviado" ? (
                <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F" }}>Enviado</span>
              ) : (
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <a href={env.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
                    Enviar no WhatsApp
                  </a>
                  <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => marcarEnviado(aberta.id, env.id)}>
                    Marcar enviado
                  </button>
                </div>
              )}
            </div>
          ))}
          <button
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
            onClick={() => setAberta(null)}
          >
            Fechar
          </button>
        </div>
      )}
    </div>
  );
}