/**
 * Mensagens de WhatsApp — só texto pronto + link wa.me.
 *
 * REGRA PERMANENTE: não há envio automático de WhatsApp. O app nunca
 * envia sozinho: ele monta a mensagem e abre o wa.me no WhatsApp do
 * celular do dono, pelo número do próprio pet shop, sem custo e sem
 * conta Business. Ver lib/lembretes.ts.
 */
import { digitsOnly, formatISODateBR } from "../../shared/format.ts";

/** Link wa.me com a mensagem já preenchida. */
export function waMeLink(phone: string, message: string): string {
  const digits = digitsOnly(phone);
  const ddi = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${ddi}?text=${encodeURIComponent(message)}`;
}

export interface BookingMessageOpts {
  shopName: string;
  clientName: string;
  petName?: string;
  serviceName: string;
  profissionalName: string;
  date: string;
  startTime: string;
}

/** Confirmação do agendamento (dono -> tutor). */
export function confirmationMessage(opts: BookingMessageOpts): string {
  const date = formatISODateBR(opts.date);
  const pet = (opts.petName ?? "").trim();
  return (
    `Oi, ${opts.clientName}! Aqui é da ${opts.shopName}. ` +
    `O ${opts.serviceName}${pet ? ` do ${pet}` : ""} com ${opts.profissionalName} está marcado para ${date} às ${opts.startTime}. ` +
    `Qualquer coisa, responde aqui.`
  );
}

/** Lembrete do atendimento (dono -> tutor). */
export function reminderMessage(opts: BookingMessageOpts): string {
  const date = formatISODateBR(opts.date);
  const pet = (opts.petName ?? "").trim();
  return (
    `Oi, ${opts.clientName}! Lembrando do ${opts.serviceName}${pet ? ` do ${pet}` : ""} com ${opts.profissionalName} ` +
    `em ${date}, às ${opts.startTime}. Te esperamos na ${opts.shopName}.`
  );
}

/** Mensagem de confirmação do agendamento, do ponto de vista do dono. */
export function confirmacaoDonoMessage(opts: BookingMessageOpts): string {
  return confirmationMessage(opts);
}
