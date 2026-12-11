/** Abas do painel do dono. */
export type Aba =
  | "hoje"
  | "agenda"
  | "pets"
  | "servicos"
  | "pacotes"
  | "produtos"
  | "caixa"
  | "lembretes"
  | "mensagens"
  | "ajustes"
  | "plano"
  | "mais";

export const NAV_PRINCIPAL: Array<{ id: Aba; label: string }> = [
  { id: "hoje", label: "Hoje" },
  { id: "agenda", label: "Agenda" },
  { id: "pets", label: "Pets" },
  { id: "caixa", label: "Caixa" },
  { id: "mais", label: "Mais" },
];
