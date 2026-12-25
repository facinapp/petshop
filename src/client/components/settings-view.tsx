/** Tela Ajustes — horários, antecedência, lembretes, sinal e Pix, assinatura, PIN do painel. */
import { useEffect, useState } from "preact/hooks";
import { api, getTenant, setToken } from "../api";
import { ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  lembrete_janelas: number[];
  retorno_dias: number;
  sinal_tipo: string;
  sinal_valor: number;
  assinatura_nome: string;
  assinatura_preco: number;
  assinatura_banhos_mes: number;
  assinatura_ativo: boolean;
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
  dias_semana: string[];
}

/**
 * Criar ou trocar o PIN do painel: o PIN novo (6 a 8 dígitos) e o PIN atual
 * ou a senha da conta. Só o login não basta. Ao trocar, as outras sessões
 * saem e esta recebe um token novo.
 */
function PinDoPainel() {
  const [pin, setPin] = useState("");
  const [pinAtual, setPinAtual] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState(false);
  const soDigitos = (v: string) => v.replace(/\D/g, "").slice(0, 8);

  async function salvarPin() {
    setErro("");
    setOk("");
    if (!/^\d{6,8}$/.test(pin)) {
      setErro("O PIN novo precisa ter de 6 a 8 dígitos.");
      return;
    }
    setSalvando(true);
    try {
      const d = await api<{ token: string; tenant: string }>("PUT", "/api/owner/pin", {
        pin, pin_atual: pinAtual || undefined, senha: senha || undefined,
      });
      setToken(d.token, d.tenant || getTenant() || undefined);
      setPin("");
      setPinAtual("");
      setSenha("");
      setOk("PIN salvo. As outras sessões do painel foram encerradas.");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div>
      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>PIN do painel</h3>
      <p style={{ color: "var(--color-text-muted)", margin: "0 0 12px", fontSize: 14 }}>
        Para criar ou trocar o PIN, confirme com o PIN atual ou com a senha da conta.
      </p>
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />
      <label class="label" htmlFor="cfg-pin-novo">PIN novo (6 a 8 dígitos)</label>
      <input
        id="cfg-pin-novo" class="field" type="password" inputMode="numeric" autoComplete="new-password" maxLength={8}
        value={pin} onInput={(e) => setPin(soDigitos((e.target as HTMLInputElement).value))}
      />
      <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-pin-atual">PIN atual</label>
          <input
            id="cfg-pin-atual" class="field" type="password" inputMode="numeric" autoComplete="current-password" maxLength={8}
            value={pinAtual} onInput={(e) => setPinAtual(soDigitos((e.target as HTMLInputElement).value))}
          />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-pin-senha">ou a senha da conta</label>
          <input
            id="cfg-pin-senha" class="field" type="password" autoComplete="current-password"
            value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)}
          />
        </div>
      </div>
      <button class="btn-secondary" style={{ marginTop: 12 }} disabled={salvando} onClick={salvarPin}>
        {salvando ? "Salvando..." : "Salvar PIN"}
      </button>
    </div>
  );
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [carregandoLista, setCarregandoLista] = useState(true);

  async function carregar() {
    setErro("");
    setCarregandoLista(true);
    try {
      const d = await api<Settings>("GET", "/api/settings");
      setSettings(d);
    } catch (e) {
      setSettings(null);
      setErro((e as Error).message || "Não foi possível carregar as configurações.");
    } finally {
      setCarregandoLista(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function salvar() {
    if (!settings) return;
    setErro("");
    setOk("");
    setCarregando(true);
    try {
      await api("PUT", "/api/settings", settings);
      setOk("Configurações salvas.");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  if (carregandoLista && !settings) {
    return <LoadingSkeleton titulo="Carregando ajustes..." linhas={4} />;
  }

  if (!settings) {
    return <ErrorState mensagem={erro || "Não foi possível carregar as configurações."} onRetry={carregar} />;
  }

  return (
    <div>
      <ScreenHeader
        titulo="Ajustes"
        subtitulo="Nome da loja, horários, lembretes, sinal e assinatura."
      />
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      <h3 style={{ fontSize: 18, margin: "8px 0 12px" }}>A loja</h3>
      <label class="label" htmlFor="cfg-nome">Nome do pet shop</label>
      <input id="cfg-nome" class="field" value={settings.nome} onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-wa">WhatsApp da loja</label>
        <input id="cfg-wa" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={settings.whatsapp} onInput={(e) => setSettings({ ...settings, whatsapp: (e.target as HTMLInputElement).value })} />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-end">Endereço</label>
        <input id="cfg-end" class="field" placeholder="Rua, número, bairro" value={settings.endereco} onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />
      </div>

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Horários</h3>
      {DIAS.map((dia, i) => {
        const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "07:00", fim: "21:00" };
        return (
          <div key={i} class="card" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={h.aberto}
                onChange={(e) => setSettings({
                  ...settings,
                  horarios: { ...settings.horarios, [String(i)]: { ...h, aberto: (e.target as HTMLInputElement).checked } },
                })}
                style={{ width: 20, height: 20, accentColor: "#12663D" }}
              />
              <span style={{ fontWeight: 600 }}>{dia}</span>
            </label>
            {h.aberto && (
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  class="field"
                  style={{ width: 84, height: 44, padding: "0 8px", textAlign: "center" }}
                  value={h.inicio}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                  })}
                />
                <span style={{ color: "#57534C" }}>às</span>
                <input
                  class="field"
                  style={{ width: 84, height: 44, padding: "0 8px", textAlign: "center" }}
                  value={h.fim}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                  })}
                />
              </span>
            )}
          </div>
        );
      })}

      <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-ant">Antecedência mínima (min)</label>
          <input
            id="cfg-ant" class="field" inputMode="numeric" type="number" min={0}
            value={settings.antecedencia_minima_min}
            onInput={(e) => setSettings({ ...settings, antecedencia_minima_min: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-int">Intervalo entre horários (min)</label>
          <input
            id="cfg-int" class="field" inputMode="numeric" type="number" min={15}
            value={settings.intervalo_min}
            onInput={(e) => setSettings({ ...settings, intervalo_min: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      </div>

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Lembretes e retorno</h3>
      <label class="label" htmlFor="cfg-jan">Lembretes antes do banho (minutos, separados por vírgula)</label>
      <input
        id="cfg-jan" class="field" placeholder="1440, 120"
        value={settings.lembrete_janelas.join(", ")}
        onInput={(e) => {
          const nums = (e.target as HTMLInputElement).value.split(",").map((v) => Number(v.trim())).filter((n) => Number.isFinite(n));
          setSettings({ ...settings, lembrete_janelas: nums });
        }}
      />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-ret">Dias sem banho para entrar em Hora de voltar</label>
        <input
          id="cfg-ret" class="field" inputMode="numeric" type="number" min={1}
          value={settings.retorno_dias}
          onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })}
        />
      </div>

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Sinal via Pix</h3>
      <label class="label" htmlFor="cfg-sinal-tipo">Tipo de sinal</label>
      <select
        id="cfg-sinal-tipo" class="field"
        value={settings.sinal_tipo}
        onChange={(e) => setSettings({ ...settings, sinal_tipo: (e.target as HTMLSelectElement).value })}
      >
        <option value="nenhum">Sem sinal</option>
        <option value="fixo">Valor fixo (R$)</option>
        <option value="percentual">Percentual do total (%)</option>
      </select>
      {settings.sinal_tipo !== "nenhum" && (
        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="cfg-sinal-v">Valor do sinal</label>
          <input
            id="cfg-sinal-v" class="field" inputMode="decimal" type="number" min={0} step="0.01"
            value={settings.sinal_valor}
            onInput={(e) => setSettings({ ...settings, sinal_valor: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      )}
      <p style={{ color: "var(--color-text-muted)", margin: "16px 0 8px", fontSize: 14 }}>
        O sinal cai na chave Pix do pet shop. Sem chave, a agenda não mostra Pix.
      </p>
      <label class="label" htmlFor="cfg-pix-chave">Chave Pix (CPF/CNPJ só números, celular com +55, e-mail ou chave aleatória)</label>
      <input
        id="cfg-pix-chave" class="field" autoComplete="off" maxLength={77}
        value={settings.pix_chave ?? ""}
        onInput={(e) => setSettings({ ...settings, pix_chave: (e.target as HTMLInputElement).value })}
      />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-pix-nome">Nome de quem recebe</label>
        <input
          id="cfg-pix-nome" class="field" maxLength={25}
          value={settings.pix_nome ?? ""}
          onInput={(e) => setSettings({ ...settings, pix_nome: (e.target as HTMLInputElement).value })}
        />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-pix-cidade">Cidade</label>
        <input
          id="cfg-pix-cidade" class="field" maxLength={15}
          value={settings.pix_cidade ?? ""}
          onInput={(e) => setSettings({ ...settings, pix_cidade: (e.target as HTMLInputElement).value })}
        />
      </div>

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Assinatura de banhos</h3>
      <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", marginBottom: 12 }}>
        <input
          type="checkbox"
          checked={settings.assinatura_ativo}
          onChange={(e) => setSettings({ ...settings, assinatura_ativo: (e.target as HTMLInputElement).checked })}
          style={{ width: 20, height: 20, accentColor: "#12663D" }}
        />
        <span style={{ fontWeight: 600 }}>Assinatura ativa</span>
      </label>
      <label class="label" htmlFor="cfg-ass-nome">Nome da assinatura</label>
      <input
        id="cfg-ass-nome" class="field" placeholder="Ex.: Banho todo mês"
        value={settings.assinatura_nome}
        onInput={(e) => setSettings({ ...settings, assinatura_nome: (e.target as HTMLInputElement).value })}
      />
      <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-ass-p">Preço mensal (R$)</label>
          <input
            id="cfg-ass-p" class="field" inputMode="decimal" type="number" min={0} step="0.01"
            value={settings.assinatura_preco}
            onInput={(e) => setSettings({ ...settings, assinatura_preco: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-ass-b">Banhos por mês</label>
          <input
            id="cfg-ass-b" class="field" inputMode="numeric" type="number" min={0}
            value={settings.assinatura_banhos_mes}
            onInput={(e) => setSettings({ ...settings, assinatura_banhos_mes: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      </div>

      <button class="btn-primary" style={{ marginTop: 24 }} disabled={carregando} onClick={salvar}>
        {carregando ? "Salvando..." : "Salvar configurações"}
      </button>

      <PinDoPainel />
    </div>
  );
}
