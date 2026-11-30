import type { FastifyInstance } from "fastify";
import type { SiteSettings } from "../site/settings.js";
import { Icon } from "../views/icons.js";
import { portraitImage, responsivePhoto } from "../views/images.js";
import { AgentBand, IDENTITY_PREFIX, NotFoundContent, PublicPage } from "../views/site.js";

export interface AboutOptions {
  site: SiteSettings;
}

/**
 * Página Sobre (/sobre, #66): a história da imobiliária ou do corretor, com a
 * foto da página (ou a profissional), o ano de início, o CRECI e as cidades.
 * Sem texto, responde 404 e não aparece no menu (sitePages).
 */
export async function aboutRoutes(app: FastifyInstance, { site }: AboutOptions): Promise<void> {
  app.get("/sobre", async (_request, reply) => {
    const identity = await site.identity();
    if (!identity.aboutText) {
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
    // A foto da página, ou a profissional (em quadrado) quando não houver.
    const { about, portrait } = identity;
    const image = about
      ? responsivePhoto(
          IDENTITY_PREFIX,
          { storageKey: about.key, width: about.width, height: about.height },
          480,
        )
      : portrait
        ? portraitImage(IDENTITY_PREFIX, portrait, 480)
        : undefined;
    const html = await (
      <PublicPage identity={identity} title={`Sobre · ${identity.name}`} current="sobre">
        <div class="wrap page-body">
          <div class="page-hero">
            <p class="eyebrow">Nossa história</p>
            <h1 safe>{identity.name}</h1>
          </div>
          <div class={image ? "about-grid" : "about-grid no-photo"}>
            {image ? (
              <div class="about-photo">
                <img
                  src={image.src}
                  srcset={image.srcset}
                  sizes="(min-width: 880px) 480px, 100vw"
                  width={image.width}
                  height={image.height}
                  alt={`Foto de ${identity.name}`}
                  fetchpriority="high"
                />
              </div>
            ) : (
              ""
            )}
            <div class="stack about-text">
              <p class="pre about-story" safe>
                {identity.aboutText}
              </p>
              {identity.activeSince || identity.creci ? (
                <dl class="facts-inline">
                  {identity.activeSince ? (
                    <div class="box">
                      <dt class="xs muted">Atuando desde</dt>
                      <dd class="num" safe>
                        {String(identity.activeSince)}
                      </dd>
                    </div>
                  ) : (
                    ""
                  )}
                  {identity.creci ? (
                    <div class="box">
                      <dt class="xs muted">CRECI</dt>
                      <dd class="num" safe>
                        {identity.creci}
                      </dd>
                    </div>
                  ) : (
                    ""
                  )}
                </dl>
              ) : (
                ""
              )}
              {identity.cities.length > 0 ? (
                <section class="stack" aria-labelledby="onde-atuamos">
                  <h2 id="onde-atuamos">Onde atuamos</h2>
                  <ul class="row city-list">
                    {identity.cities.map((city) => (
                      <li class="chip chip-brand">
                        <Icon name="pin" />
                        <span safe>{city}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : (
                ""
              )}
            </div>
          </div>
          <div class="sec-end about-cta">
            <AgentBand identity={identity} />
          </div>
        </div>
      </PublicPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
}
