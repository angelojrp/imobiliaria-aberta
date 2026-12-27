import {
  countEntryForms,
  type EntryForms,
  SECOND_ENTRY_SNOOZE_DAYS,
} from "../auth/second-entry.js";
import { CsrfField } from "./forms.js";
import { Icon } from "./icons.js";

/** Guia "Perdi meu celular" (#530), ligado pela tela de entrada e pelo aviso do Início. */
export const LOST_PHONE_GUIDE_URL =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides/perdi-meu-celular.md";

export const SECOND_ENTRY_SNOOZE_PATH = "/painel/segunda-entrada/adiar";

/** O que a pessoa perde hoje, conforme a única forma que ela tem. */
function risk(forms: EntryForms, providerName: string): { title: string; text: string } {
  if (countEntryForms(forms) === 0) {
    return {
      title: "Você ainda não tem como entrar de novo no painel.",
      text: "Quando esta sessão terminar, ou se perder este aparelho, você fica sem acesso. Não saia do painel antes de ter outra forma de entrar.",
    };
  }
  const title = "Você só tem uma forma de entrar no painel.";
  if (forms.passkeys > 0) {
    return {
      title,
      text: "Se perder o aparelho em que entra com a digital ou o rosto, pode ficar sem acesso.",
    };
  }
  if (forms.emailConfigured) {
    return { title, text: "Hoje você só entra pelo link enviado ao seu e-mail." };
  }
  return { title, text: `Hoje você só entra com a sua conta ${providerName}.` };
}

/**
 * Aviso do Início enquanto a pessoa tem menos de duas formas de entrada (#530):
 * outra passkey ou, para o dono, o e-mail de envio. Pode ser adiado.
 */
export function SecondEntryNotice({
  forms,
  owner,
  providerName,
  csrf,
}: {
  forms: EntryForms;
  owner: boolean;
  providerName: string;
  csrf: string;
}): JSX.Element {
  const { title, text } = risk(forms, providerName);
  return (
    <div class="alert alert-warn" role="status" data-second-entry>
      <Icon name="alert" />
      <div class="stack second-entry">
        <p>
          <b safe>{title}</b> <span safe>{text}</span>
        </p>
        <ul>
          <li>
            {forms.passkeys === 0 ? (
              <a href="/painel/seguranca">
                Cadastrar este aparelho, para entrar com a digital ou o rosto
              </a>
            ) : (
              <>
                Cadastre outro aparelho, como o computador ou outro celular:{" "}
                <a
                  href={`${LOST_PHONE_GUIDE_URL}#cadastrar-outro-aparelho`}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  como fazer
                </a>
                .
              </>
            )}
          </li>
          {owner && !forms.emailConfigured ? (
            <li>
              <a href="/painel/email">Configurar o e-mail de envio</a>, para também entrar pelo
              link.
            </li>
          ) : (
            ""
          )}
        </ul>
        <form method="post" action={SECOND_ENTRY_SNOOZE_PATH}>
          <CsrfField token={csrf} />
          <button type="submit" class="btn btn-secondary btn-sm">
            {`Lembrar daqui a ${SECOND_ENTRY_SNOOZE_DAYS} dias`}
          </button>
        </form>
      </div>
    </div>
  );
}
