/**
 * Plano do pet shop — ÚNICO ponto de configuração de teto, carência e preço.
 *
 * Trocar um número aqui muda o servidor inteiro (contador, carência,
 * bloqueio e telas). Nada mais no código carrega esses valores fixos.
 */

export const PLANO_CONFIG = {
  /** Mês do contador é calculado neste fuso, não em UTC. */
  fusoHorario: "America/Sao_Paulo",

  gratis: {
    /** Atendimentos concluídos por mês (banho, tosa, serviço do pet). */
    atendimentosPorMes: 40,
    usuariosNoPainel: 1,
  },

  /** Horas de carência depois de bater o teto; tudo segue funcionando. */
  carenciaHoras: 72,

  /** Linha da marca nas páginas públicas do plano grátis. */
  marcaFacin: "Banho marcado com o facin",

  /**
   * PROPOSTA de preço, aguardando decisão do Tales. NÃO é cobrança ativa:
   * não existe gateway, Pix automático nem webhook. A ativação do plano é
   * manual (suporte) e fica registrada em `tenant_plano`. Estes valores
   * não são enviados ao painel nem às páginas públicas.
   */
  precoProposto: {
    planoPagoMes: 39.9,
    usuarioExtraMes: 9.9,
    segundaUnidadeMes: 19.9,
  },
} as const;

/** Recursos que só o plano pago libera (o grátis nunca perde dado por isso). */
export const RECURSOS_PAGOS = ["avisos_vacina", "venda_balcao", "sem_marca"] as const;
export type RecursoPago = (typeof RECURSOS_PAGOS)[number];
