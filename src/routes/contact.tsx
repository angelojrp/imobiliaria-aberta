import type { FastifyInstance } from "fastify";
import type { Database } from "../db/client.js";
import {
  addressGeoUrl,
  addressMapUrl,
  formatWhatsapp,
  hasContact,
  phoneUrl,
  type SiteSettings,
  SOCIAL_KEYS,
  SOCIAL_NETWORKS,
  whatsappUrl,
} from "../site/settings.js";
import { listPublicTeam } from "../site/team.js";
import { Icon } from "../views/icons.js";
import { portraitImage } from "../views/images.js";
import { IDENTITY_PREFIX, NotFoundContent, PublicPage, SOCIAL_ICONS } from "../views/site.js";
import { MemberPhoto } from "../views/team.js";

export interface ContactOptions {
  db: Database;
  site: SiteSettings;
}

/**
 * Página de contato (/contato, #68), sem formulário. WhatsApp em destaque, telefone, e-mail, horário, endereço com
 * link geo: (sem mapa de terceiros), redes sociais e a equipe. Sem nenhum meio
 * de contato, responde 404 e não aparece no menu.
 */
export async function contactRoutes(
  app: FastifyInstance,
  { db, site }: ContactOptions,
): Promise<void> {
  app.get("/contato", async (_request, reply) => {
    const identity = await site.identity();
    if (!hasContact(identity)) {
      const html = await (
        <PublicPage
          identity={identity}
          title={`Página não encontrada · ${identity.name}`}
          current=""
        >
          <NotFoundContent />
        </PublicPage>
      );
      return reply.code(404).type("text/html; charset=utf-8").send(html);
    }
    const team = identity.teamSize > 0 ? await listPublicTeam(db) : [];
    // Uma pessoa só, com o WhatsApp do site, repetiria o botão principal (#612).
    const showTeam =
      team.length > 1 || (team.length === 1 && team[0]?.whatsapp !== identity.whatsapp);
    const networks = SOCIAL_KEYS.filter((network) => identity.social[network]);
    const portrait = identity.portrait
      ? portraitImage(IDENTITY_PREFIX, identity.portrait, 64)
      : undefined;
    const html = await (
      <PublicPage identity={identity} title={`Contato · ${identity.name}`} current="contato">
        <div class="wrap page-body">
          <div class="page-hero">
            <p class="eyebrow">Contato</p>
            <h1>Como prefere falar com a gente?</h1>
          </div>
          <div class="contact-grid">
            <div class="box stack contact-main">
              {identity.whatsapp ? (
                <>
                  <div class="row contact-wa">
                    {portrait ? (
                      <img
                        class="avatar av-64"
                        src={portrait.src}
                        srcset={portrait.srcset}
                        sizes="64px"
                        width={portrait.width}
                        height={portrait.height}
                        alt={`Foto de ${identity.name}`}
                      />
                    ) : (
                      ""
                    )}
                    <div class="stack">
                      <h2 class="contact-h">WhatsApp</h2>
                      <span class="num contact-number" safe>
                        {formatWhatsapp(identity.whatsapp)}
                      </span>
                    </div>
                  </div>
                  <p class="t2">É o jeito mais rápido. Conte o que procura ou mande o anúncio.</p>
                  <a
                    class="btn btn-primary btn-lg btn-block"
                    href={whatsappUrl(identity.whatsapp)}
                    rel="noopener noreferrer"
                  >
                    <Icon name="chat" />
                    Conversar no WhatsApp
                  </a>
                </>
              ) : (
                ""
              )}
              {identity.phone || identity.email || identity.hours ? (
                <ul class="contact-lines">
                  {identity.phone ? (
                    <li>
                      <a class="contact-line" href={phoneUrl(identity.phone)}>
                        <span class="ic">
                          <Icon name="phone" />
                        </span>
                        <span class="stack">
                          <b>Telefone</b>
                          <span class="small t2 num" safe>
                            {formatWhatsapp(identity.phone)}
                          </span>
                        </span>
                      </a>
                    </li>
                  ) : (
                    ""
                  )}
                  {identity.email ? (
                    <li>
                      <a class="contact-line" href={`mailto:${identity.email}`}>
                        <span class="ic">
                          <Icon name="mail" />
                        </span>
                        <span class="stack">
                          <b>E-mail</b>
                          <span class="small t2" safe>
                            {identity.email}
                          </span>
                        </span>
                      </a>
                    </li>
                  ) : (
                    ""
                  )}
                  {identity.hours ? (
                    <li class="contact-line">
                      <span class="ic">
                        <Icon name="clock" />
                      </span>
                      <span class="stack">
                        <b>Atendimento</b>
                        <span class="small t2 pre" safe>
                          {identity.hours}
                        </span>
                      </span>
                    </li>
                  ) : (
                    ""
                  )}
                </ul>
              ) : (
                ""
              )}
            </div>
            <div class="stack">
              {identity.address ? (
                <section class="box stack" aria-labelledby="escritorio">
                  <h2 id="escritorio" class="contact-h">
                    Escritório
                  </h2>
                  <p class="t2" safe>
                    {identity.address}
                  </p>
                  <a
                    class="btn btn-secondary"
                    href={addressMapUrl(identity.address)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Icon name="map" />
                    Ver no mapa
                  </a>
                  <a class="btn btn-secondary" href={addressGeoUrl(identity.address)}>
                    <Icon name="map" />
                    Abrir no aplicativo de mapas
                  </a>
                </section>
              ) : (
                ""
              )}
              {networks.length > 0 ? (
                <section class="box stack" aria-labelledby="redes">
                  <h2 id="redes" class="contact-h">
                    Redes sociais
                  </h2>
                  <div class="row">
                    {networks.map((network) => (
                      <a
                        class="btn btn-secondary btn-sm"
                        href={identity.social[network]}
                        rel="noopener noreferrer me"
                      >
                        <Icon name={SOCIAL_ICONS[network]} size={18} />
                        <span>{SOCIAL_NETWORKS[network].label}</span>
                      </a>
                    ))}
                  </div>
                </section>
              ) : (
                ""
              )}
              {showTeam ? (
                <section class="box stack" aria-labelledby="equipe-contato">
                  <h2 id="equipe-contato" class="contact-h">
                    Prefere alguém da equipe?
                  </h2>
                  <ul class="contact-lines">
                    {team.map((member) => (
                      <li>
                        <a
                          class="contact-line"
                          href={whatsappUrl(member.whatsapp)}
                          rel="noopener noreferrer"
                          aria-label={`Conversar com ${member.name} no WhatsApp`}
                        >
                          <span class="avatar-frame av-48">
                            <MemberPhoto member={member} size={48} />
                          </span>
                          <span class="stack grow">
                            <b safe>{member.name}</b>
                            {member.role ? (
                              <span class="small t2" safe>
                                {member.role}
                              </span>
                            ) : (
                              ""
                            )}
                          </span>
                          <Icon name="chat" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : (
                ""
              )}
            </div>
          </div>
        </div>
      </PublicPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
}
