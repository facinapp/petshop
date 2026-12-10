/** Tela Mensagens — avisos para tutores, com link wa.me. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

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
  const [mostrarNova, setMostrarNova] = useState(false);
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
      setMostrarNova(false);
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

  if (carregandoLista && !pronta) return <LoadingSkeleton titulo="Carregando mensagens..." />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  return (
    <div>
      <ScreenHeader
        titulo="Mensagens"
        subtitulo="Avisos prontos para abrir no WhatsApp do tutor."
        acao={
          <button class="btn-primary" style={{ width: "auto", padding: "0 14px", height: 48 }} onClick={() => setMostrarNova((v) => !v)}>
            {mostrarNova ? "Fechar" : "Nova"}
          </button>
        }
      />
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {mostrarNova && (
        <div class="card" style={{ marginBottom: 16 }}>
          <p style={{ margin: "0 0 8px", fontWeight: 600 }}>Nova mensagem</p>
          <p style={{ color: "var(--color-text-muted)", fontSize: 14, margin: "0 0 12px" }}>
            Use {"{nome}"} para o tutor e {"{pet}"} para o nome do pet. Você toca em Enviar no WhatsApp
            e a conversa abre no seu celular com o texto pronto.
          </p>
          <label class="label" htmlFor="msg-titulo">Título</label>
          <input id="msg-titulo" class="field" placeholder="Ex.: Promoção de banho" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="msg-texto">Mensagem</label>
            <textarea
              id="msg-texto" class="field"
              placeholder="Oi, {nome}! O {pet} está com horário livre..."
              value={texto}
              onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)}
            />
          </div>
          <button class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || !titulo || !texto} onClick={criar}>
            {carregando ? "Criando..." : "Criar mensagem"}
          </button>
        </div>
      )}

      {mensagens.length === 0 && !mostrarNova && (
        <EmptyState
          titulo="Nenhuma mensagem ainda"
          texto="Crie um aviso com título e texto. Depois você abre cada envio e manda no WhatsApp."
          acao="Nova mensagem"
          onAcao={() => setMostrarNova(true)}
        />
      )}

      {mensagens.map((m) => (
        <button
          key={m.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
          onClick={() => abrir(m.id, m.titulo)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{m.titulo}</p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
            {m.enviados ?? 0} de {m.envios ?? 0} enviados
          </p>
        </button>
      ))}

      {aberta && (
        <div class="card" style={{ marginTop: 8 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{aberta.titulo}</p>
          {aberta.envios.length === 0 && (
            <p style={{ color: "var(--color-text-muted)", fontSize: 14, marginTop: 12 }}>Nenhum envio nesta mensagem.</p>
          )}
          {aberta.envios.map((env) => (
            <div key={env.id} style={{ borderTop: "1px solid var(--color-border-hairline)", padding: "12px 0" }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{env.tutor_name}</p>
              <p style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{env.mensagem}</p>
              {env.status === "enviado" ? (
                <span class="pill" style={{ background: "var(--color-success-bg)", color: "var(--color-success-text)" }}>Enviado</span>
              ) : (
                <div class="touch-row">
                  <a href={env.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", flex: 1 }}>
                    Enviar no WhatsApp
                  </a>
                  <button class="btn-secondary" style={{ flex: 1 }} onClick={() => marcarEnviado(aberta.id, env.id)}>
                    Marcar enviado
                  </button>
                </div>
              )}
            </div>
          ))}
          <button class="btn-ghost" onClick={() => setAberta(null)}>Fechar</button>
        </div>
      )}
    </div>
  );
}
