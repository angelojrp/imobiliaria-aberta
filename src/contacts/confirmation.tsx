import { dayTimeText } from "../agenda/time.js";
import type { PublicListing } from "../catalog/catalog.js";
import { offerPriceLabel, PROPERTY_TYPE_LABELS } from "../catalog/model.js";
import {
  contrastColor,
  DEFAULT_REPLY_DEADLINE,
  formatWhatsapp,
  type SiteIdentity,
} from "../site/settings.js";
import { locationText } from "../views/catalog.js";
import { logoImage, photoVariantUrl } from "../views/images.js";
import { PURPOSE_BADGES } from "../views/offer-card.js";
import { IDENTITY_PREFIX } from "../views/site.js";
import {
  CONTACT_PERIOD_LABELS,
  type ContactKind,
  type ContactPeriod,
  requestSummary,
} from "./model.js";

/**
 * E-mail "Recebemos seu pedido" (#167, protótipo P23): mensagem fixa e
 * transparente, sem IA e sem fingir ser o corretor. Diz quem vai retornar, de
 * qual telefone, até quando e em qual período, mostra o imóvel e até três
 * parecidos, e explica por que a pessoa recebeu a mensagem, com o link para
 * apagar os dados (ADR-011 §4 e §8).
 */

/** Quem retorna o pedido: o corretor responsável do imóvel ou, sem ele, o próprio site. */
export interface ReplyContact {
  name: string;
  /** Telefone de onde vem o retorno, só dígitos com o DDI 55; undefined: não há. */
  phone: string | undefined;
}

export interface ConfirmationInput {
  identity: SiteIdentity;
  /** Endereço público do site, sem barra final: os links do e-mail são absolutos. */
  baseUrl: string;
  /** Imóvel do pedido; `featured` é a oferta pedida. */
  listing: PublicListing;
  similar: PublicListing[];
  name: string;
  kind: ContactKind;
  /** Null no contato registrado no painel (#488), que não pergunta o período. */
  period: ContactPeriod | null;
  /** Horário pedido para a visita (#495), ainda a confirmar; null sem horário. */
  visitAt: Date | null;
  reply: ReplyContact;
  /** Link que abre a conversa no WhatsApp já com a mensagem do anúncio. */
  chatUrl: string | undefined;
  /** Link "Apagar meus dados" (id e token do contato). */
  eraseUrl: string;
  /** Registrado no painel por quem atende (#488), e não enviado pelo anúncio. */
  registered?: boolean | undefined;
}

export interface ConfirmationEmail {
  subject: string;
  text: string;
  html: string;
}

export const absolute = (baseUrl: string, path: string) => new URL(path, baseUrl).href;

export function listingLink(baseUrl: string, listing: PublicListing): string {
  return absolute(baseUrl, `/imoveis/${listing.id}?finalidade=${listing.featured.purpose}`);
}

export function firstName(name: string): string {
  return name.split(" ")[0] ?? name;
}

/** "Casa · Centro, Cidade Exemplo" (só o que o anúncio já mostra). */
export function listingPlace(listing: PublicListing): string {
  const place = locationText({ ...listing.location, reference: "" });
  return [PROPERTY_TYPE_LABELS[listing.property.type].split(" (")[0], place]
    .filter(Boolean)
    .join(" · ");
}

export function replyLine(reply: ReplyContact): string {
  return reply.phone ? `${reply.name}, pelo telefone ${formatWhatsapp(reply.phone)}` : reply.name;
}

function headline(kind: ContactKind): string {
  return kind === "visit"
    ? "Recebemos seu pedido de visita"
    : "Recebemos seu pedido de informações";
}

/** Linha do período ou do horário pedido, que só vale depois de confirmado. */
function whenFact({
  kind,
  period,
  visitAt,
}: Pick<ConfirmationInput, "kind" | "period" | "visitAt">): [string, string] | null {
  if (visitAt) return ["Horário pedido", `${dayTimeText(visitAt)}, ainda a confirmar`];
  if (!period) return null;
  return [
    kind === "visit" ? "Período escolhido" : "Melhor período para o retorno",
    CONTACT_PERIOD_LABELS[period],
  ];
}

/** Por que a pessoa recebeu a mensagem, até o convite a usar o link de apagar. */
function reasonText({
  identity,
  kind,
  period,
  visitAt,
  registered,
}: Pick<ConfirmationInput, "identity" | "kind" | "period" | "visitAt" | "registered">): string {
  const request = requestSummary(kind, visitAt ? null : period).toLocaleLowerCase("pt-BR");
  const where = registered
    ? `registrado pela equipe de ${identity.name}, para receber esta confirmação`
    : "feito no anúncio";
  return `Você recebeu este e-mail porque este endereço foi informado num pedido (${request}) ${where}. Se não foi você, ou se quiser apagar seus dados, use o link`;
}

function textVersion(input: ConfirmationInput): string {
  const { identity, baseUrl, listing, similar, reply, kind } = input;
  const when = whenFact(input);
  const offer = listing.featured;
  const lines = [
    `Olá, ${firstName(input.name)}!`,
    "",
    `${headline(kind)} de ${identity.name}. O imóvel é "${listing.property.title}".`,
    "",
    `Quem retorna: ${replyLine(reply)}`,
    `Retorno previsto: ${identity.replyDeadline ?? DEFAULT_REPLY_DEADLINE}`,
    ...(when ? [when.join(": ")] : []),
    "",
    "Seu pedido",
    `${listing.property.title} · ${PURPOSE_BADGES[offer.purpose]} · ${offerPriceLabel(offer.purpose, offer.priceCents)}`,
    listingPlace(listing),
    listingLink(baseUrl, listing),
  ];
  if (input.chatUrl) lines.push("", `Falar agora no WhatsApp: ${input.chatUrl}`);
  if (similar.length > 0) {
    lines.push("", "Imóveis parecidos");
    for (const item of similar) {
      lines.push(
        `- ${item.property.title} · ${offerPriceLabel(item.featured.purpose, item.featured.priceCents)}`,
        `  ${listingPlace(item)}`,
        `  ${listingLink(baseUrl, item)}`,
      );
    }
  }
  lines.push(
    "",
    "--",
    `Esta é uma mensagem automática do site de ${identity.name}. Ela não foi escrita por uma pessoa: quem responde o seu pedido é ${reply.name}.`,
    `${reasonText(input)} abaixo.`,
    `Apagar meus dados: ${input.eraseUrl}`,
    `Como cuidamos dos seus dados: ${absolute(baseUrl, "/privacidade")}`,
  );
  return lines.join("\n");
}

export const FONT = "font-family:Arial,Helvetica,sans-serif";
export const INK = "#1c2430";
export const MUTED = "#566070";

/** Cartão de um imóvel: foto (se houver), selo, título, preço e local. */
export function PropertyCard({
  baseUrl,
  listing,
  accent,
  compact = false,
}: {
  baseUrl: string;
  listing: PublicListing;
  accent: string;
  compact?: boolean;
}): JSX.Element {
  const offer = listing.featured;
  const cover = listing.photos[0];
  const link = listingLink(baseUrl, listing);
  return (
    <table
      role="presentation"
      width="100%"
      cellpadding="0"
      cellspacing="0"
      style="border:1px solid #d9dee6;border-radius:8px;border-collapse:separate;overflow:hidden"
    >
      <tr>
        {cover ? (
          <td style={`width:${compact ? 96 : 160}px`} valign="top">
            <a href={link}>
              <img
                src={absolute(baseUrl, photoVariantUrl("/fotos", cover, "480"))}
                width={compact ? "96" : "160"}
                alt={`Foto de ${listing.property.title}`}
                style={`display:block;width:${compact ? 96 : 160}px;height:auto;border:0`}
              />
            </a>
          </td>
        ) : (
          ""
        )}
        <td valign="top" style={`padding:12px 14px;${FONT}`}>
          <div style={`font-size:12px;font-weight:bold;color:${accent};text-transform:uppercase`}>
            <span safe>{PURPOSE_BADGES[offer.purpose]}</span>
          </div>
          <div
            style={`font-size:${compact ? 15 : 17}px;font-weight:bold;color:${INK};margin:4px 0`}
          >
            <a href={link} style={`color:${INK};text-decoration:none`} safe>
              {listing.property.title}
            </a>
          </div>
          <div style={`font-size:${compact ? 15 : 18}px;color:${INK}`}>
            <span safe>{offerPriceLabel(offer.purpose, offer.priceCents)}</span>
          </div>
          <div style={`font-size:13px;color:${MUTED};margin-top:4px`}>
            <span safe>{listingPlace(listing)}</span>
          </div>
        </td>
      </tr>
    </table>
  );
}

export function Fact({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <tr>
      <td style={`padding:4px 12px 4px 0;font-size:13px;color:${MUTED};${FONT}`} valign="top" safe>
        {label}
      </td>
      <td style={`padding:4px 0;font-size:15px;font-weight:bold;color:${INK};${FONT}`} safe>
        {value}
      </td>
    </tr>
  );
}

async function htmlVersion(input: ConfirmationInput): Promise<string> {
  const { identity, baseUrl, listing, similar, reply, kind } = input;
  const when = whenFact(input);
  const accent = identity.color;
  const onAccent = contrastColor(accent);
  const logo = identity.logo ? logoImage(IDENTITY_PREFIX, identity.logo, 36) : undefined;
  return `<!doctype html>${await (
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title safe>{headline(kind)}</title>
      </head>
      <body style={`margin:0;padding:0;background:#f2f4f7;${FONT}`}>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td align="center" style="padding:16px">
              <table
                role="presentation"
                width="100%"
                cellpadding="0"
                cellspacing="0"
                style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden"
              >
                <tr>
                  <td style={`background:${accent};padding:16px 24px;color:${onAccent};${FONT}`}>
                    {logo ? (
                      <img
                        src={absolute(baseUrl, logo.src)}
                        width={logo.width}
                        height={logo.height}
                        alt={identity.name}
                        style="display:block;border:0"
                      />
                    ) : (
                      <span style="font-size:20px;font-weight:bold" safe>
                        {identity.name}
                      </span>
                    )}
                  </td>
                </tr>
                <tr>
                  <td style={`padding:24px;color:${INK};${FONT}`}>
                    <h1 style="margin:0 0 8px;font-size:22px;line-height:1.3" safe>
                      {headline(kind)}
                    </h1>
                    <p style="margin:0 0 16px;font-size:15px;line-height:1.5" safe>
                      {`Olá, ${firstName(input.name)}! Seu pedido já está com ${reply.name}.`}
                    </p>
                    <table role="presentation" cellpadding="0" cellspacing="0">
                      <Fact label="Quem retorna" value={replyLine(reply)} />
                      <Fact
                        label="Retorno previsto"
                        value={identity.replyDeadline ?? DEFAULT_REPLY_DEADLINE}
                      />
                      {when ? <Fact label={when[0]} value={when[1]} /> : ""}
                    </table>
                    <div style="height:20px" />
                    <PropertyCard baseUrl={baseUrl} listing={listing} accent={accent} />
                    {input.chatUrl ? (
                      <p style="margin:20px 0 0">
                        <a
                          href={input.chatUrl}
                          style={`display:inline-block;background:${accent};color:${onAccent};padding:12px 20px;border-radius:6px;font-size:15px;font-weight:bold;text-decoration:none`}
                        >
                          Falar agora no WhatsApp
                        </a>
                      </p>
                    ) : (
                      ""
                    )}
                    {similar.length > 0 ? (
                      <>
                        <h2 style="margin:28px 0 12px;font-size:17px">Imóveis parecidos</h2>
                        {similar.map((item) => (
                          <div style="margin-bottom:10px">
                            <PropertyCard
                              baseUrl={baseUrl}
                              listing={item}
                              accent={accent}
                              compact
                            />
                          </div>
                        ))}
                      </>
                    ) : (
                      ""
                    )}
                  </td>
                </tr>
                <tr>
                  <td
                    style={`padding:16px 24px 24px;border-top:1px solid #d9dee6;font-size:12px;line-height:1.6;color:${MUTED};${FONT}`}
                  >
                    <p style="margin:0 0 8px" safe>
                      {`Esta é uma mensagem automática do site de ${identity.name}. Ela não foi escrita por uma pessoa: quem responde o seu pedido é ${reply.name}.`}
                    </p>
                    <p style="margin:0 0 8px">
                      <span safe>{`${reasonText(input)} `}</span>
                      <a href={input.eraseUrl} style={`color:${INK}`}>
                        Apagar meus dados
                      </a>
                      <span>.</span>
                    </p>
                    <p style="margin:0">
                      <a href={absolute(baseUrl, "/privacidade")} style={`color:${INK}`}>
                        Como cuidamos dos seus dados
                      </a>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  )}`;
}

/** Monta o assunto e o corpo (texto e HTML) da confirmação do pedido. */
export async function buildConfirmationEmail(input: ConfirmationInput): Promise<ConfirmationEmail> {
  return {
    subject: `${headline(input.kind)} · ${input.listing.property.title}`,
    text: textVersion(input),
    html: await htmlVersion(input),
  };
}
