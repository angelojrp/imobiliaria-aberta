import { DEFAULT_REPLY_DEADLINE, type SiteIdentity } from "../site/settings.js";
import {
  absolute,
  type ConfirmationEmail,
  Fact,
  firstName,
  INK,
  type ReplyContact,
  replyLine,
} from "./confirmation.js";
import { EmailButton, emailShell } from "./email-shell.js";
import { leadTypeName, OWNER_LEAD_PURPOSE_VALUES, type OwnerLead } from "./owner-lead.js";

export interface OwnerLeadEmailInput {
  identity: SiteIdentity;
  baseUrl: string;
  lead: OwnerLead;
  name: string;
  reply: ReplyContact;
  chatUrl: string | undefined;
  /** Link "Apagar meus dados" (id e token do contato). */
  eraseUrl: string;
}

/**
 * E-mail "Recebemos seu pedido" do proprietário (#210): mensagem fixa e
 * automática, como a do pedido do anúncio (#167). O bairro e a mensagem, que
 * são texto livre, ficam de fora: quem digita o e-mail de um terceiro não usa
 * o site para mandar texto a ele.
 */
export async function buildOwnerLeadEmail(input: OwnerLeadEmailInput): Promise<ConfirmationEmail> {
  const { identity, baseUrl, lead, reply, chatUrl, eraseUrl } = input;
  const title = `Recebemos seu pedido para ${OWNER_LEAD_PURPOSE_VALUES[lead.purpose]} o imóvel`;
  const property = `${leadTypeName(lead.propertyType)} em ${lead.city.name} – ${lead.city.stateCode}`;
  const deadline = identity.replyDeadline ?? DEFAULT_REPLY_DEADLINE;
  const privacy = absolute(baseUrl, "/privacidade");
  const automatic = `Esta é uma mensagem automática do site de ${identity.name}. Ela não foi escrita por uma pessoa: quem responde o seu pedido é ${reply.name}.`;
  const why =
    "Você recebeu este e-mail porque este endereço foi informado no formulário Anuncie seu imóvel. Se não foi você, ou se quiser apagar seus dados, use o link abaixo. Depois que o imóvel for cadastrado, peça a exclusão a quem atende você.";
  const text = [
    `Olá, ${firstName(input.name)}!`,
    "",
    `${title}.`,
    "",
    `Quem retorna: ${replyLine(reply)}`,
    `Retorno previsto: ${deadline}`,
    `Imóvel: ${property}`,
    ...(chatUrl ? ["", `Falar agora no WhatsApp: ${chatUrl}`] : []),
    "",
    "--",
    automatic,
    why,
    `Apagar meus dados: ${eraseUrl}`,
    `Como cuidamos dos seus dados: ${privacy}`,
  ].join("\n");
  const html = await emailShell({
    identity,
    baseUrl,
    title,
    body: (
      <>
        <h1 style="margin:0 0 8px;font-size:22px;line-height:1.3" safe>
          {title}
        </h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5" safe>
          {`Olá, ${firstName(input.name)}! Seu pedido já está com ${reply.name}.`}
        </p>
        <table role="presentation" cellpadding="0" cellspacing="0">
          <Fact label="Quem retorna" value={replyLine(reply)} />
          <Fact label="Retorno previsto" value={deadline} />
          <Fact label="Imóvel" value={property} />
        </table>
        {chatUrl ? (
          <p style="margin:20px 0 0">
            <EmailButton href={chatUrl} label="Falar agora no WhatsApp" accent={identity.color} />
          </p>
        ) : (
          ""
        )}
      </>
    ),
    footer: (
      <>
        <p style="margin:0 0 8px" safe>
          {automatic}
        </p>
        <p style="margin:0 0 8px">{why}</p>
        <p style="margin:0">
          <a href={eraseUrl} style={`color:${INK}`}>
            Apagar meus dados
          </a>
          <span> · </span>
          <a href={privacy} style={`color:${INK}`}>
            Como cuidamos dos seus dados
          </a>
        </p>
      </>
    ),
  });
  return { subject: `${title} · ${identity.name}`, text, html };
}
