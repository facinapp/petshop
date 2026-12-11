/** Menu Mais — todos os módulos com nome próprio. */
import type { Aba } from "../nav";

const ITENS: Array<{ id: Aba; nome: string; texto: string }> = [
  { id: "hoje", nome: "Hoje", texto: "Resumo e próximos do dia" },
  { id: "agenda", nome: "Agenda", texto: "Banhos, tosas e status" },
  { id: "pets", nome: "Pets e clientes", texto: "Fichas, tutores e vacinas" },
  { id: "servicos", nome: "Serviços", texto: "Preços por porte" },
  { id: "pacotes", nome: "Pacotes", texto: "Créditos de banho" },
  { id: "produtos", nome: "Produtos", texto: "Estoque da loja" },
  { id: "caixa", nome: "Caixa", texto: "Receita e comissões" },
  { id: "lembretes", nome: "Lembretes", texto: "WhatsApp e retornos" },
  { id: "mensagens", nome: "Mensagens", texto: "Avisos para tutores" },
  { id: "ajustes", nome: "Ajustes", texto: "Horários e a loja" },
  { id: "plano", nome: "Plano", texto: "Uso do mês e o que está liberado" },
];

export function MaisView(props: { onAbrir: (aba: Aba) => void }) {
  return (
    <div>
      <h1 class="screen-title" style={{ margin: "8px 0 4px" }}>Mais</h1>
      <p class="screen-sub" style={{ marginBottom: 20 }}>
        Todos os módulos do painel, cada um na sua tela.
      </p>
      <div class="mais-grid">
        {ITENS.map((item) => (
          <button key={item.id} class="mais-item" onClick={() => props.onAbrir(item.id)}>
            <strong>{item.nome}</strong>
            <span>{item.texto}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
