import type { FastifyInstance } from "fastify";
import { UNCONFIRMED_DAYS } from "../alerts/model.js";
import { RETENTION_MONTHS } from "../contacts/model.js";
import { OWNER_LEAD_PATH } from "../contacts/owner-lead.js";
import { formatCreci } from "../site/creci.js";
import {
  formatWhatsapp,
  type SiteIdentity,
  type SiteSettings,
  whatsappUrl,
} from "../site/settings.js";
import { PublicPage } from "../views/site.js";

export interface PrivacyOptions {
  site: SiteSettings;
}

/** Canais para pedir a exclusão e os demais direitos do titular, a partir da identidade. */
function Channels({ identity }: { identity: SiteIdentity }): JSX.Element {
  const items: JSX.Element[] = [];
  if (identity.whatsapp) {
    items.push(
      <li>
        <a href={whatsappUrl(identity.whatsapp)} rel="noopener noreferrer" safe>
          {`WhatsApp ${formatWhatsapp(identity.whatsapp)}`}
        </a>
      </li>,
    );
  }
  if (identity.email) {
    items.push(
      <li>
        <a href={`mailto:${identity.email}`} safe>
          {`E-mail ${identity.email}`}
        </a>
      </li>,
    );
  }
  if (identity.phone) {
    items.push(<li safe>{`Telefone ${formatWhatsapp(identity.phone)}`}</li>);
  }
  if (identity.address) {
    items.push(<li safe>{`Endereço ${identity.address}`}</li>);
  }
  if (items.length === 0) {
    return <p>Fale com a gente pelos contatos que aparecem no anúncio.</p>;
  }
  return <ul>{items}</ul>;
}

/**
 * Aviso de privacidade (/privacidade, ADR-011 §1), montado a partir da
 * identidade do site: quem é o controlador, o que o formulário do anúncio
 * guarda, para quê, com qual base legal, por quanto tempo e como apagar. Existe
 * em toda instalação, porque os formulários do site apontam para ele.
 */
export async function privacyRoutes(app: FastifyInstance, { site }: PrivacyOptions): Promise<void> {
  app.get("/privacidade", async (_request, reply) => {
    const identity = await site.identity();
    const html = await (
      <PublicPage identity={identity} title={`Privacidade · ${identity.name}`} current="">
        <div class="wrap page-body">
          <div class="page-hero">
            <p class="eyebrow">Privacidade</p>
            <h1>Como cuidamos dos seus dados</h1>
          </div>
          <div class="stack privacy">
            <section class="stack" aria-labelledby="quem">
              <h2 id="quem">Quem cuida dos dados</h2>
              <p safe>
                {`${identity.name} decide o que é feito com os dados deixados neste site e responde por eles (controlador, na Lei Geral de Proteção de Dados, Lei 13.709/2018).${identity.creci ? ` ${formatCreci(identity.creci)}.` : ""}`}
              </p>
              <p>
                A hospedagem do site e o serviço de e-mail contratados guardam e transmitem os dados
                só para o site funcionar. Ninguém mais recebe esses dados.
              </p>
            </section>
            <section class="stack" aria-labelledby="pedido">
              <h2 id="pedido">Pedido de visita ou de informação</h2>
              <p>
                Quando você pede uma visita ou mais informações no anúncio de um imóvel, guardamos:
              </p>
              <ul>
                <li>seu nome e telefone com DDD;</li>
                <li>seu e-mail, só se você informar (o campo é opcional);</li>
                <li>
                  se o pedido é de visita ou de informação, o melhor período ou o horário que você
                  escolher e a mensagem, se houver;
                </li>
                <li>o imóvel do anúncio e por onde você chegou a ele (busca, QR Code, link);</li>
                <li>a versão do texto de autorização que você marcou e o momento em que marcou.</li>
              </ul>
              <p>
                <b>Para quê:</b> só para retornar o contato sobre aquele imóvel e acompanhar o
                atendimento. <b>Base legal:</b> o seu consentimento (art. 7º, I), dado na caixa do
                formulário. Sem ela marcada, o pedido não é gravado.
              </p>
              <p>
                Se você informar o e-mail, enviamos na hora uma confirmação do pedido, com o nome e
                o telefone de quem vai retornar, o prazo, o imóvel e até três imóveis parecidos. É
                uma mensagem automática, fixa, que não foi escrita por uma pessoa. O e-mail só é
                usado para isso: não enviamos outras mensagens, e ele não entra em nenhuma lista. A
                mensagem traz o link "Apagar meus dados", que apaga o seu pedido sem pedir senha nem
                cadastro.
              </p>
              <p>
                <b>Quem vê:</b> as pessoas da equipe que usam o painel do site, e o corretor só os
                pedidos dos imóveis que ele atende. Os pedidos nunca aparecem no site nem são
                enviados a portais.
              </p>
            </section>
            <section class="stack" aria-labelledby="proprietario">
              <h2 id="proprietario">Pedido para anunciar ou avaliar um imóvel</h2>
              <p>
                Quando você pede, em <a href={OWNER_LEAD_PATH}>Anuncie seu imóvel</a>, para vender,
                alugar ou avaliar o seu imóvel, guardamos:
              </p>
              <ul>
                <li>seu nome e telefone com DDD;</li>
                <li>seu e-mail, só se você informar (o campo é opcional);</li>
                <li>
                  o que você quer fazer, o tipo do imóvel, o município, o bairro, a área aproximada
                  e os quartos;
                </li>
                <li>a mensagem, se houver, e por onde você chegou ao site;</li>
                <li>a versão do texto de autorização que você marcou e o momento em que marcou.</li>
              </ul>
              <p>
                Não pedimos o endereço completo, a matrícula nem documentos. <b>Para quê:</b> só
                para retornar o contato sobre esse imóvel. <b>Base legal:</b> o seu consentimento
                (art. 7º, I), dado na caixa do formulário. Sem ela marcada, o pedido não é gravado.
                Se você informar o e-mail, enviamos uma confirmação automática, com o link "Apagar
                meus dados".
              </p>
              <p>
                {`Se o imóvel não for cadastrado, os dados são apagados ${RETENTION_MONTHS} meses depois do encerramento do atendimento. Se for, seu nome, telefone, e-mail e a mensagem passam para o cadastro do proprietário, que só a equipe do site vê. Eles ficam lá para captar e anunciar o imóvel, a seu pedido (art. 7º, V), enquanto ele estiver no painel. Nesse caso o link do e-mail deixa de valer: peça a exclusão pelos canais do fim desta página.`}
              </p>
              <p>
                <b>Quem vê:</b> as pessoas da equipe que usam o painel do site, e o corretor só os
                pedidos que ele atende. O pedido nunca aparece no site nem é enviado a portais.
              </p>
            </section>
            <section class="stack" aria-labelledby="visita-marcada">
              <h2 id="visita-marcada">Visita marcada</h2>
              <p>
                Quando a visita é marcada, guardamos o dia, a hora, o imóvel e quem acompanha. Se o
                pedido veio pelo site, a visita usa os dados dele e segue o mesmo prazo. O horário
                que você escolhe no anúncio fica reservado até o corretor confirmar ou propor outro.
                O anúncio mostra só os horários livres, sem dizer quem ocupou os demais. Se você
                pediu a visita por outro canal (WhatsApp ou telefone), guardamos só o seu nome, a
                seu pedido, para marcar e fazer a visita (art. 7º, V).
              </p>
              <p>
                {`Se você deixou o e-mail no pedido, pode receber o convite da visita, com o dia, a hora, o imóvel, a localização que o anúncio mostra e o arquivo para guardar no calendário, também com o link "Apagar meus dados". O calendário do celular de quem acompanha mostra só o seu primeiro nome. O nome de quem pediu por outro canal é apagado ${RETENTION_MONTHS} meses depois da data da visita.`}
              </p>
            </section>
            <section class="stack" aria-labelledby="alerta">
              <h2 id="alerta">Alerta de imóvel novo</h2>
              <p>
                Quando a busca não encontra nenhum imóvel, você pode pedir para ser avisado por
                e-mail quando aparecer um. Guardamos:
              </p>
              <ul>
                <li>o seu e-mail;</li>
                <li>os critérios da busca: tipo, finalidade, local ou bairro e preço máximo;</li>
                <li>
                  a versão do texto de autorização que você marcou, o momento em que marcou e o da
                  confirmação;
                </li>
                <li>os imóveis que já avisamos, para não repetir o aviso.</li>
              </ul>
              <p>
                <b>Para quê:</b> só para avisar dos imóveis novos com esses critérios.{" "}
                <b>Base legal:</b> o seu consentimento (art. 7º, I), dado na caixa do formulário e
                confirmado pelo link do e-mail. Sem a confirmação, nada é enviado.
              </p>
              <p>
                {`O pedido não confirmado é apagado ${UNCONFIRMED_DAYS} dias depois. O confirmado fica até você cancelar: todo e-mail do alerta traz o link "Cancelar alerta", que apaga o e-mail e os critérios na hora, sem senha nem cadastro. O alerta nunca aparece no site nem é enviado a portais.`}
              </p>
            </section>
            <section class="stack" aria-labelledby="prazo">
              <h2 id="prazo">Por quanto tempo</h2>
              <p>
                {`Nome, telefone, e-mail e mensagem são apagados ${RETENTION_MONTHS} meses depois do encerramento do atendimento. Um pedido sem nenhuma movimentação por ${RETENTION_MONTHS} meses também é encerrado e apagado. Depois disso, fica só uma contagem sem identificação (por exemplo, quantos pedidos um imóvel recebeu no mês).`}
              </p>
              <p>
                As cópias de segurança da hospedagem podem guardar o dado apagado até serem
                substituídas pelas seguintes.
              </p>
            </section>
            <section class="stack" aria-labelledby="visita">
              <h2 id="visita">Quem só visita o site</h2>
              <p>
                O site não guarda o endereço IP, o navegador nem um identificador de quem só olha os
                anúncios. O único cookie do formulário é o de segurança, que impede envios forjados
                por outros sites. O registro técnico da hospedagem anota os acessos pelo prazo dela,
                sem o conteúdo do formulário.
              </p>
              <p>
                A conversa pelo WhatsApp fica no aplicativo, fora do site, e não segue este aviso.
              </p>
            </section>
            <section class="stack" aria-labelledby="direitos">
              <h2 id="direitos">Como apagar e seus direitos</h2>
              <p>
                Você pode pedir a qualquer momento para ver, corrigir ou apagar seus dados, ou
                retirar a autorização (art. 18 da LGPD). O pedido é atendido sem custo. Fale com a
                gente:
              </p>
              <Channels identity={identity} />
            </section>
          </div>
        </div>
      </PublicPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
}
