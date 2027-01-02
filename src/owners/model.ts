import { addDays, isDay } from "../agenda/model.js";
import { normalizeEmail, normalizeWhatsapp } from "../site/settings.js";

/**
 * Proprietário do imóvel e a autorização dele (#171, protótipo P13,
 * ADR-011). Dado de terceiro, privado: só o painel lê, e nunca uma resposta
 * pública. Os códigos (em inglês) vão para o banco; os rótulos, para a tela.
 */

/** Exclusiva ou sem exclusividade: a única distinção que o MVP guarda. */
export const AUTHORIZATION_TYPES = ["exclusive", "non_exclusive"] as const;
export type AuthorizationType = (typeof AUTHORIZATION_TYPES)[number];

export const AUTHORIZATION_TYPE_LABELS: Record<AuthorizationType, string> = {
  exclusive: "Exclusiva",
  non_exclusive: "Sem exclusividade",
};

export function isAuthorizationType(value: string): value is AuthorizationType {
  return (AUTHORIZATION_TYPES as readonly string[]).includes(value);
}

/**
 * Marca por imóvel que tira o aviso de anúncio sem autorização (#577): a
 * autorização existe fora do sistema, ou o imóvel é de quem anuncia.
 */
export const AUTHORIZATION_WAIVERS = ["external", "own"] as const;
export type AuthorizationWaiver = (typeof AUTHORIZATION_WAIVERS)[number];

export const AUTHORIZATION_WAIVER_LABELS: Record<AuthorizationWaiver, string> = {
  external: "Tenho a autorização fora do sistema",
  own: "Imóvel próprio",
};

/** Dias de antecedência do aviso de vencimento; fixo no código, como o texto da tela. */
export const EXPIRY_NOTICE_DAYS = 15;

export const OWNER_NAME_MIN = 2;
export const OWNER_NAME_MAX = 120;
/** Cabe a mensagem do pedido do site (500) com a finalidade e o bairro informado (#210). */
export const OWNER_NOTES_MAX = 700;
const EMAIL_MAX = 254;
/** Comissão em pontos-base (1% = 100): de 0,01% a 100%. */
export const COMMISSION_MAX_BP = 10_000;
const LAST_YEAR = 2100;

/** Campos do formulário como chegaram, para devolver a tela com o que foi digitado. */
export interface OwnerFormInput {
  name: string;
  phone: string;
  email: string;
  notes: string;
  authType: string;
  startsOn: string;
  expiresOn: string;
  commission: string;
  /** "Avisar 15 dias antes do vencimento": a caixa marcada. */
  notify: boolean;
}

export type OwnerFormErrors = Partial<
  Record<
    "name" | "phone" | "email" | "notes" | "authType" | "startsOn" | "expiresOn" | "commission",
    string
  >
>;

/** Proprietário conferido, pronto para gravar. */
export interface OwnerInput {
  name: string;
  /** Só dígitos, com o DDI 55; null sem telefone. */
  phone: string | null;
  email: string | null;
  notes: string | null;
  /** Sem tipo, não há autorização: início, validade e comissão ficam null. */
  authType: AuthorizationType | null;
  /** Dias de calendário ("2026-12-03"), sem fuso. */
  startsOn: string | null;
  expiresOn: string | null;
  commissionBp: number | null;
  notifyBeforeExpiry: boolean;
}

/** Mensagens fixas do formulário: nada digitado é refletido nelas. */
export const OWNER_FORM_MESSAGES = {
  name: `Informe o nome do proprietário (de ${OWNER_NAME_MIN} a ${OWNER_NAME_MAX} letras).`,
  phone: "Informe um telefone com DDD, por exemplo (11) 90000-0000, ou deixe em branco.",
  email: "Informe um e-mail válido, como nome@exemplo.com.br, ou deixe o campo em branco.",
  notes: `As observações podem ter até ${OWNER_NOTES_MAX} caracteres.`,
  authType: "Escolha o tipo da autorização ou deixe em branco se ainda não há.",
  startsOn: "Informe o dia em que a autorização começa.",
  expiresOn: "Informe o dia em que a autorização vence.",
  order: "A validade não pode ser antes do início.",
  commission: "Informe a comissão em porcentagem, por exemplo 6 ou 5,5.",
} as const;

/**
 * Comissão digitada ("6", "5,5", "5.50", "6%") em pontos-base, ou null se
 * inválida. Aceita até duas casas, de 0,01% a 100%.
 */
export function parseCommission(raw: string): number | null {
  const value = raw.trim().replace(/\s*%$/, "");
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(value)) return null;
  const [whole = "0", fraction = ""] = value.replace(",", ".").split(".");
  const basisPoints = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return basisPoints >= 1 && basisPoints <= COMMISSION_MAX_BP ? basisPoints : null;
}

/** Pontos-base para exibição: 600 → "6", 550 → "5,5", 525 → "5,25". */
export function commissionText(basisPoints: number): string {
  const whole = Math.floor(basisPoints / 100);
  const fraction = String(basisPoints % 100)
    .padStart(2, "0")
    .replace(/0$/, "");
  return fraction && fraction !== "0" ? `${whole},${fraction}` : String(whole);
}

function validDay(value: string): boolean {
  return (
    isDay(value) && Number(value.slice(0, 4)) >= 2000 && Number(value.slice(0, 4)) <= LAST_YEAR
  );
}

/**
 * Confere o formulário. O nome é o único campo obrigatório; a autorização é
 * opcional, mas, com o tipo escolhido, início e validade são obrigatórios e a
 * validade não pode ser anterior ao início. Sem tipo, os demais campos da
 * autorização são ignorados.
 */
export function parseOwnerForm(
  input: OwnerFormInput,
): { ok: true; value: OwnerInput } | { ok: false; errors: OwnerFormErrors } {
  const errors: OwnerFormErrors = {};
  const name = input.name.trim().replace(/\s+/g, " ");
  if ([...name].length < OWNER_NAME_MIN || [...name].length > OWNER_NAME_MAX) {
    errors.name = OWNER_FORM_MESSAGES.name;
  }
  const typedPhone = input.phone.trim();
  const phone = typedPhone ? normalizeWhatsapp(typedPhone) : null;
  if (typedPhone && !phone) errors.phone = OWNER_FORM_MESSAGES.phone;
  const typedEmail = input.email.trim();
  const email = typedEmail && typedEmail.length <= EMAIL_MAX ? normalizeEmail(typedEmail) : null;
  if (typedEmail && !email) errors.email = OWNER_FORM_MESSAGES.email;
  const notes = input.notes.trim().replace(/\r\n/g, "\n");
  if ([...notes].length > OWNER_NOTES_MAX) errors.notes = OWNER_FORM_MESSAGES.notes;

  const typedType = input.authType.trim();
  const authType = isAuthorizationType(typedType) ? typedType : null;
  if (typedType && !authType) errors.authType = OWNER_FORM_MESSAGES.authType;
  let startsOn: string | null = null;
  let expiresOn: string | null = null;
  let commissionBp: number | null = null;
  if (authType) {
    startsOn = input.startsOn.trim();
    expiresOn = input.expiresOn.trim();
    if (!validDay(startsOn)) errors.startsOn = OWNER_FORM_MESSAGES.startsOn;
    if (!validDay(expiresOn)) errors.expiresOn = OWNER_FORM_MESSAGES.expiresOn;
    else if (!errors.startsOn && expiresOn < startsOn) errors.expiresOn = OWNER_FORM_MESSAGES.order;
    const typedCommission = input.commission.trim();
    if (typedCommission) {
      commissionBp = parseCommission(typedCommission);
      if (commissionBp === null) errors.commission = OWNER_FORM_MESSAGES.commission;
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      phone,
      email,
      notes: notes || null,
      authType,
      startsOn,
      expiresOn,
      commissionBp,
      notifyBeforeExpiry: input.notify,
    },
  };
}

/** Dias inteiros de `today` até `expiresOn` (ambos dias de Brasília); negativo: já venceu. */
export function daysUntil(expiresOn: string, today: string): number {
  const [year, month, day] = expiresOn.split("-").map(Number) as [number, number, number];
  const [todayYear, todayMonth, todayDay] = today.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return Math.round(
    (Date.UTC(year, month - 1, day) - Date.UTC(todayYear, todayMonth - 1, todayDay)) / 86_400_000,
  );
}

/** Último dia do aviso: a autorização que vence até esta data entra nas pendências. */
export function noticeLimit(today: string): string {
  return addDays(today, EXPIRY_NOTICE_DAYS);
}

/** Situação da validade, para o selo: o tom, o ícone e o texto ("Vence em 12 dias"). */
export interface ExpiryBadge {
  tone: "ok" | "warn" | "err";
  text: string;
}

export function expiryBadge(daysLeft: number): ExpiryBadge {
  if (daysLeft < 0) {
    const days = -daysLeft;
    return { tone: "err", text: `Vencida há ${days} ${days === 1 ? "dia" : "dias"}` };
  }
  if (daysLeft === 0) return { tone: "warn", text: "Vence hoje" };
  if (daysLeft === 1) return { tone: "warn", text: "Vence amanhã" };
  return {
    tone: daysLeft <= EXPIRY_NOTICE_DAYS ? "warn" : "ok",
    text: `Vence em ${daysLeft} dias`,
  };
}
