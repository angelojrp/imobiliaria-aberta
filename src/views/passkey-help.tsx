import { Icon } from "./icons.js";
import { LOST_PHONE_GUIDE_URL } from "./second-entry.js";

/** Para quem não tem como receber o link: o guia de recuperação do acesso. */
const NO_EMAIL_GUIDE_URL = `${LOST_PHONE_GUIDE_URL}#não-tenho-nenhum-dos-dois`;

function Why(): JSX.Element {
  return (
    <>
      <b>Usa uma chave de segurança (pendrive) sem PIN?</b> Ela não é aceita: o painel pede a
      digital, o rosto ou o PIN para confirmar que é você. Sem isso, quem achasse a chave entraria
      no painel.{" "}
    </>
  );
}

/**
 * Explicação da verificação da pessoa na passkey (#580), escondida até
 * assets/passkey.js revelar: o servidor recusou a resposta sem verificação, ou o
 * navegador não concluiu o pedido (é assim que a maioria recusa uma chave sem PIN).
 */
export function PasskeyLoginHelp({
  emailConfigured,
  emailAnchor,
}: {
  emailConfigured: boolean;
  /** id da seção "Receber link por e-mail" da mesma tela. */
  emailAnchor: string;
}): JSX.Element {
  return (
    <div class="alert alert-warn" role="status" data-passkey-unverified hidden>
      <Icon name="alert" />
      <span>
        <Why />
        {emailConfigured ? (
          <>
            <a href={`#${emailAnchor}`}>Peça o link por e-mail</a> para entrar. Depois, crie um PIN
            na chave ou cadastre o celular ou o computador.
          </>
        ) : (
          <>
            O e-mail de envio deste site não está configurado, então o link não chega. Para
            recuperar o acesso, crie um PIN na chave, nas configurações do computador ou do
            navegador, e tente de novo, ou entre por outro aparelho já cadastrado. Se não der, o
            dono pede um link de acesso a quem cuida da hospedagem, e a equipe fala com o dono:{" "}
            <a href={NO_EMAIL_GUIDE_URL} rel="noopener noreferrer" target="_blank">
              veja como
            </a>
            .
          </>
        )}
      </span>
    </div>
  );
}

/** A mesma explicação no cadastro, com a pessoa já dentro do painel. */
export function PasskeyRegisterHelp({
  emailConfigured,
}: {
  emailConfigured: boolean;
}): JSX.Element {
  return (
    <div class="alert alert-warn" role="status" data-passkey-unverified hidden>
      <Icon name="alert" />
      <span>
        <Why />
        Crie um PIN na chave, nas configurações do computador ou do navegador, e tente de novo, ou
        cadastre o celular ou o computador.{" "}
        {emailConfigured
          ? "Enquanto isso, você entra pelo link por e-mail, na tela de entrada."
          : "O e-mail de envio deste site não está configurado: não saia do painel antes de cadastrar um aparelho ou configurar o e-mail."}
      </span>
    </div>
  );
}
