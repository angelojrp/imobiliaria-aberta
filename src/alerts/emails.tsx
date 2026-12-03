import type { PublicListing } from "../catalog/catalog.js";
import { formatOfferPrice } from "../catalog/model.js";
import {
  absolute,
  FONT,
  INK,
  listingLink,
  listingPlace,
  MUTED,
  PropertyCard,
} from "../contacts/confirmation.js";
import { contrastColor, type SiteIdentity } from "../site/settings.js";
import { logoImage } from "../views/images.js";
import { IDENTITY_PREFIX } from "../views/site.js";
import { UNCONFIRMED_DAYS } from "./model.js";

/**
 * E-mails do alerta de imóvel novo (#175): a confirmação da inscrição (dupla
 * adesão) e o aviso das ofertas compatíveis. Mensagens fixas e automáticas que
 * dizem por que a pessoa as recebeu e levam o link "Cancelar alerta", também
 * como descadastro de um clique (RFC 8058, ADR-011 §4).
 */

export interface AlertEmail {
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
}

/** Descadastro de um clique: o cliente de e-mail faz POST no link com o token. */
export function unsubscribeHeaders(cancelUrl: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${cancelUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

function criteriaLine(criteria: string[]): string {
  return criteria.join(" · ");
}

/** Moldura com a marca do site: cabeçalho na cor do site, corpo e rodapé. */
async function shell({
  identity,
  baseUrl,
  title,
  body,
  footer,
}: {
  identity: SiteIdentity;
  baseUrl: string;
  title: string;
  body: JSX.Element;
  footer: JSX.Element;
}): Promise<string> {
  const accent = identity.color;
  const onAccent = contrastColor(accent);
  const logo = identity.logo ? logoImage(IDENTITY_PREFIX, identity.logo, 36) : undefined;
  return `<!doctype html>${await (
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title safe>{title}</title>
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
                  <td style={`padding:24px;color:${INK};${FONT}`}>{body}</td>
                </tr>
                <tr>
                  <td
                    style={`padding:16px 24px 24px;border-top:1px solid #d9dee6;font-size:12px;line-height:1.6;color:${MUTED};${FONT}`}
                  >
                    {footer}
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

function Button({ href, label, accent }: { href: string; label: string; accent: string }) {
  return (
    <a
      href={href}
      style={`display:inline-block;background:${accent};color:${contrastColor(accent)};padding:12px 20px;border-radius:6px;font-size:15px;font-weight:bold;text-decoration:none`}
      safe
    >
      {label}
    </a>
  );
}

export interface AlertConfirmationInput {
  identity: SiteIdentity;
  baseUrl: string;
  /** Critérios em palavras (criteriaLabels). */
  criteria: string[];
  confirmUrl: string;
  cancelUrl: string;
}

/** "Confirme seu alerta": sem a confirmação, nada é enviado e a inscrição sai em 7 dias. */
export async function buildAlertConfirmationEmail(
  input: AlertConfirmationInput,
): Promise<AlertEmail> {
  const { identity, baseUrl, criteria, confirmUrl, cancelUrl } = input;
  const privacy = absolute(baseUrl, "/privacidade");
  const title = "Confirme seu alerta de imóveis";
  const why = `Você recebeu este e-mail porque este endereço foi informado no site de ${identity.name} para receber os imóveis novos com estes critérios. Sem a confirmação, nada é enviado, e o pedido é apagado em ${UNCONFIRMED_DAYS} dias. Se não foi você, ignore esta mensagem ou cancele pelo link abaixo.`;
  const text = [
    "Olá!",
    "",
    `Recebemos um pedido para avisar este e-mail quando aparecer em ${identity.name} um imóvel com estes critérios:`,
    criteriaLine(criteria),
    "",
    `Para começar a receber, confirme o alerta: ${confirmUrl}`,
    "",
    "--",
    `Esta é uma mensagem automática do site de ${identity.name}.`,
    why,
    `Cancelar alerta: ${cancelUrl}`,
    `Como cuidamos dos seus dados: ${privacy}`,
  ].join("\n");
  const html = await shell({
    identity,
    baseUrl,
    title,
    body: (
      <>
        <h1 style="margin:0 0 8px;font-size:22px;line-height:1.3">
          Confirme seu alerta de imóveis
        </h1>
        <p style="margin:0 0 12px;font-size:15px;line-height:1.5" safe>
          {`Recebemos um pedido para avisar este e-mail quando aparecer em ${identity.name} um imóvel com estes critérios:`}
        </p>
        <p style="margin:0 0 20px;font-size:15px;font-weight:bold" safe>
          {criteriaLine(criteria)}
        </p>
        <p style="margin:0">
          <Button href={confirmUrl} label="Confirmar alerta" accent={identity.color} />
        </p>
      </>
    ),
    footer: (
      <>
        <p style="margin:0 0 8px" safe>
          {`Esta é uma mensagem automática do site de ${identity.name}. ${why}`}
        </p>
        <p style="margin:0">
          <a href={cancelUrl} style={`color:${INK}`}>
            Cancelar alerta
          </a>
          <span> · </span>
          <a href={privacy} style={`color:${INK}`}>
            Como cuidamos dos seus dados
          </a>
        </p>
      </>
    ),
  });
  return {
    subject: `${title} · ${identity.name}`,
    text,
    html,
    headers: unsubscribeHeaders(cancelUrl),
  };
}

export interface AlertMatchInput {
  identity: SiteIdentity;
  baseUrl: string;
  criteria: string[];
  /** Imóveis novos compatíveis, com a oferta compatível em destaque. */
  listings: PublicListing[];
  cancelUrl: string;
}

/** Aviso das ofertas novas compatíveis com o alerta. */
export async function buildAlertMatchEmail(input: AlertMatchInput): Promise<AlertEmail> {
  const { identity, baseUrl, criteria, listings, cancelUrl } = input;
  const privacy = absolute(baseUrl, "/privacidade");
  const title =
    listings.length === 1
      ? "Apareceu um imóvel para o seu alerta"
      : `Apareceram ${listings.length} imóveis para o seu alerta`;
  const why = `Você recebeu este e-mail porque confirmou um alerta no site de ${identity.name} com estes critérios: ${criteriaLine(criteria)}.`;
  const lines = [`${title}.`, ""];
  for (const listing of listings) {
    lines.push(
      `- ${listing.property.title} · ${formatOfferPrice(listing.featured.purpose, listing.featured.priceCents)}`,
      `  ${listingPlace(listing)}`,
      `  ${listingLink(baseUrl, listing)}`,
    );
  }
  lines.push(
    "",
    "--",
    `Esta é uma mensagem automática do site de ${identity.name}.`,
    why,
    `Cancelar alerta: ${cancelUrl}`,
    `Como cuidamos dos seus dados: ${privacy}`,
  );
  const html = await shell({
    identity,
    baseUrl,
    title,
    body: (
      <>
        <h1 style="margin:0 0 8px;font-size:22px;line-height:1.3" safe>
          {title}
        </h1>
        <p style="margin:0 0 20px;font-size:15px;line-height:1.5" safe>
          {criteriaLine(criteria)}
        </p>
        {listings.map((listing) => (
          <div style="margin-bottom:10px">
            <PropertyCard baseUrl={baseUrl} listing={listing} accent={identity.color} />
          </div>
        ))}
      </>
    ),
    footer: (
      <>
        <p style="margin:0 0 8px" safe>
          {`Esta é uma mensagem automática do site de ${identity.name}. ${why}`}
        </p>
        <p style="margin:0">
          <a href={cancelUrl} style={`color:${INK}`}>
            Cancelar alerta
          </a>
          <span> · </span>
          <a href={privacy} style={`color:${INK}`}>
            Como cuidamos dos seus dados
          </a>
        </p>
      </>
    ),
  });
  return {
    subject: `${title} · ${identity.name}`,
    text: lines.join("\n"),
    html,
    headers: unsubscribeHeaders(cancelUrl),
  };
}
