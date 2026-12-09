/**
 * Mensagens por WhatsApp — disparo manual via wa.me, sem API paga.
 *
 * O facin NÃO envia sozinho: o dono toca "Enviar no WhatsApp" e o WhatsApp
 * abre no celular dele, com a mensagem pronta, pelo número do pet shop.
 * Funções puras, usadas pelo servidor e pelo painel.
 */
import { digitsOnly } from "./format.ts";

/** Primeiro nome — o que entra no lugar de {nome} na mensagem. */
export function primeiroNome(nome: string): string {
  return (nome ?? "").trim().split(/\s+/)[0] ?? "";
}

/**
 * Troca {nome} pelo primeiro nome do tutor e {pet} pelo nome do pet.
 * Sem placeholders, devolve o texto.
 */
export function renderMensagem(template: string, nome: string, pet = ""): string {
  return (template ?? "")
    .replace(/\{nome\}/g, primeiroNome(nome))
    .replace(/\{pet\}/g, (pet ?? "").trim());
}

/**
 * Dígitos do telefone prontos para o wa.me: DDI 55 + DDD + número.
 * Sem DDD (só 8/9 dígitos) ou curto demais, devolve "" — sem link quebrado.
 */
export function normalizePhoneWaMe(phone: string): string {
  const d = digitsOnly(phone);
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if (d.length === 12 || d.length === 13) return d.startsWith("55") ? d : "";
  return "";
}

/** Link wa.me que abre a conversa com a mensagem pronta para enviar. */
export function waMeLink(phone: string, message: string): string {
  const digits = normalizePhoneWaMe(phone);
  if (!digits) return "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/** Data AAAA-MM-DD em DD/MM/AAAA, sem depender do locale. */
export function formatDataBR(dateISO: string): string {
  const [y, m, d] = (dateISO ?? "").split("-");
  return d && m && y ? `${d}/${m}/${y}` : dateISO;
}

/**
 * Mensagem de CONFIRMAÇÃO que o dono envia ao tutor (1 toque no painel):
 * "o horário do pet está confirmado".
 */
export function confirmacaoDonoMessage(opts: {
  shopName: string;
  clientName: string;
  petName?: string;
  serviceName: string;
  profissionalName: string;
  date: string;
  startTime: string;
}): string {
  const pet = (opts.petName ?? "").trim();
  return (
    `Olá, ${primeiroNome(opts.clientName)}! O horário na ${opts.shopName} está confirmado:\n` +
    `${opts.serviceName}${pet ? ` para ${pet}` : ""} com ${opts.profissionalName}, dia ${formatDataBR(opts.date)} às ${opts.startTime}.\n` +
    `Te esperamos. Qualquer coisa, responde aqui.`
  );
}

/** Mensagem de RETORNO para tutor cujo pet ficou sem banho há um tempo. */
export function retornoMessage(opts: {
  shopName: string;
  clientName: string;
  petName?: string;
  diasSemVisita: number;
}): string {
  const dias = opts.diasSemVisita >= 30
    ? `faz ${Math.round(opts.diasSemVisita / 30)} ${Math.round(opts.diasSemVisita / 30) === 1 ? "mês" : "meses"}`
    : `faz ${opts.diasSemVisita} dias`;
  const pet = (opts.petName ?? "").trim();
  return (
    `Oi, ${primeiroNome(opts.clientName)}! Aqui é da ${opts.shopName} — ${dias} que ${pet ? pet : "seu pet"} não vem tomar banho. ` +
    `Quer marcar um horário essa semana?`
  );
}

/** Aviso de vacina vencendo ou vencida. */
export function vacinaMessage(opts: {
  shopName: string;
  clientName: string;
  petName: string;
  vacinaNome: string;
  proximaDose: string;
  vencida: boolean;
}): string {
  const quando = formatDataBR(opts.proximaDose);
  if (opts.vencida) {
    return (
      `Oi, ${primeiroNome(opts.clientName)}! A vacina ${opts.vacinaNome} do ${opts.petName} venceu em ${quando}. ` +
      `Aqui é da ${opts.shopName} — quer que a gente anote a próxima dose?`
    );
  }
  return (
    `Oi, ${primeiroNome(opts.clientName)}! A vacina ${opts.vacinaNome} do ${opts.petName} vence em ${quando}. ` +
    `Aqui é da ${opts.shopName} — qualquer dúvida, responde aqui.`
  );
}
