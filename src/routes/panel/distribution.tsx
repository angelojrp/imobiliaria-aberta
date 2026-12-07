import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import {
  DISTRIBUTION_LABELS,
  DISTRIBUTIONS,
  type DistributionOverview,
  distributionOverview,
  saveDistribution,
} from "../../contacts/distribution.js";
import type { Database } from "../../db/client.js";
import type { SiteSettings } from "../../site/settings.js";
import { CsrfField, Notice } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { Chip, PanelHead, PanelPage, type PanelShell, panelShell } from "../../views/panel.js";
import { requireOwner } from "./context.js";
import { IdentityTabs } from "./site.js";

export interface DistributionPanelOptions {
  db: Database;
  site: SiteSettings;
}

const BASE = "/painel/site/contatos";

/** Avisos fixos depois de uma ação: nada da URL é refletido. */
const NOTICES: Record<string, string> = {
  salvo: "Regra salva.",
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
// Várias caixas marcadas chegam como lista; uma só, como texto.
const Body = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    regra: Type.String({ maxLength: 20 }),
    corretores: Type.Optional(
      Type.Union([
        Type.String({ maxLength: 60 }),
        Type.Array(Type.String({ maxLength: 60 }), { maxItems: 100 }),
      ]),
    ),
  },
  { additionalProperties: false },
);

function DistributionPage({
  shell,
  overview,
  notice,
  invalid = false,
}: {
  shell: PanelShell;
  overview: DistributionOverview;
  notice?: string | undefined;
  invalid?: boolean;
}): JSX.Element {
  const { distribution, rows, emptyQueue } = overview;
  return (
    <PanelPage shell={shell} title="Quem recebe os contatos do site" current="site">
      <PanelHead title="Identidade do site" />
      <IdentityTabs current="contatos" />
      <Notice message={notice} />
      {invalid ? (
        <p class="alert alert-err" role="alert">
          Nada foi salvo. Escolha uma das regras e envie de novo.
        </p>
      ) : (
        ""
      )}
      <form method="post" action={BASE} class="box stack pn-form">
        <CsrfField token={shell.csrf} />
        <h2>Quem recebe os contatos do site</h2>
        <p class="t2">
          Imóvel com corretor responsável: o botão de WhatsApp e os pedidos de visita e de
          informação vão direto para ele. A regra abaixo vale para os imóveis sem responsável.
        </p>
        <fieldset class="stack">
          <legend>Imóveis sem responsável</legend>
          {DISTRIBUTIONS.map((option) => (
            <label>
              <input
                type="radio"
                name="regra"
                value={option}
                checked={option === distribution}
                required
              />{" "}
              <span safe>{DISTRIBUTION_LABELS[option]}</span>
            </label>
          ))}
        </fieldset>
        <p class="small t2">
          No rodízio, cada novo pedido do formulário vai para o próximo da lista, sem fila de espera
          nem metas. O botão de WhatsApp do anúncio sem responsável segue no número da imobiliária.
        </p>
        {emptyQueue ? (
          <p class="alert alert-warn" role="status">
            <Icon name="alert" />
            <span>
              Ninguém está na fila: marque pelo menos um corretor que apareça no site. Enquanto
              isso, os pedidos de imóveis sem responsável ficam sem corretor atribuído.
            </span>
          </p>
        ) : (
          ""
        )}
        {rows.length === 0 ? (
          <p class="t2">
            A Equipe está vazia. Acrescente os corretores em{" "}
            <a href="/painel/site/equipe">Equipe</a>.
          </p>
        ) : (
          <ul class="box lead-list" aria-label="Corretores no rodízio">
            {rows.map(({ member, eligible, monthContacts, next }) => (
              <li class="lead-row">
                <span class="stack lead-main">
                  <label>
                    <input
                      type="checkbox"
                      name="corretores"
                      value={member.id}
                      checked={member.inRotation}
                    />{" "}
                    <b safe>{member.name}</b>
                  </label>
                  <span class="row">
                    {next ? (
                      <Chip tone="brand" icon="check-circle">
                        Próxima da fila
                      </Chip>
                    ) : (
                      ""
                    )}
                    {!member.inRotation ? (
                      <Chip tone="neutral" icon="eye-off">
                        Fora do rodízio
                      </Chip>
                    ) : !eligible ? (
                      <Chip tone="warn" icon="alert">
                        {member.isPublic
                          ? "Sem WhatsApp válido: fica fora da fila"
                          : "Oculta no site: fica fora da fila"}
                      </Chip>
                    ) : (
                      ""
                    )}
                  </span>
                </span>
                <span class="small t2 lead-when">
                  <b class="num" safe>
                    {String(monthContacts)}
                  </b>{" "}
                  {monthContacts === 1 ? "contato no mês" : "contatos no mês"}
                </span>
              </li>
            ))}
          </ul>
        )}
        <button type="submit" class="btn btn-primary">
          Salvar
        </button>
      </form>
    </PanelPage>
  );
}

/**
 * Quem recebe os contatos do site (/painel/site/contatos, #168, protótipo P17):
 * a regra dos imóveis sem responsável (número da imobiliária ou rodízio), quem
 * está marcado no rodízio, a próxima da fila e os contatos do mês de cada
 * corretor. Só o dono altera e vê a tela.
 */
export const distributionPanelRoutes: FastifyPluginAsyncTypebox<DistributionPanelOptions> = async (
  app,
  { db, site },
) => {
  app.addHook("onRequest", requireOwner);

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const [identity, overview] = await Promise.all([site.identity(), distributionOverview(db)]);
    const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
    const shell = panelShell(request, reply, identity.name);
    const html = await (<DistributionPage shell={shell} overview={overview} notice={notice} />);
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.post("/", { schema: { body: Body } }, async (request, reply) => {
    const { regra, corretores } = request.body;
    const marked = corretores === undefined ? [] : [corretores].flat();
    if (await saveDistribution(db, regra, marked))
      return reply.redirect(`${BASE}?aviso=salvo`, 303);
    const [identity, overview] = await Promise.all([site.identity(), distributionOverview(db)]);
    const shell = panelShell(request, reply, identity.name);
    const html = await (<DistributionPage shell={shell} overview={overview} invalid />);
    return reply.code(400).type("text/html; charset=utf-8").send(html);
  });
};
