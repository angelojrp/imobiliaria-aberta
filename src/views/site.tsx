import type { PropsWithChildren } from "@kitajs/html";
import { OWNER_LEAD_PATH } from "../contacts/owner-lead.js";
import type { AssistantLink } from "../marketplace/assistant-link.js";
import { PROJECT_PAGE_URL } from "../project.js";
import { assetUrl } from "../routes/assets.js";
import { formatCreci } from "../site/creci.js";
import {
  formatWhatsapp,
  hasContact,
  type SiteIdentity,
  type SiteImage,
  SOCIAL_KEYS,
  SOCIAL_NETWORKS,
  type SocialNetwork,
  whatsappUrl,
} from "../site/settings.js";
import { Icon, type IconName } from "./icons.js";
import { logoImage, portraitImage } from "./images.js";
import { Layout, type PageMeta } from "./layout.js";

/** Prefixo das imagens da identidade (src/routes/identity.ts). */
export const IDENTITY_PREFIX = "/identidade";

/** Endereço público do logotipo ou da foto original (src/routes/identity.ts). */
export const siteImageUrl = (image: SiteImage) => `${IDENTITY_PREFIX}/${image.key}`;

/** Largura e altura para uma altura ou largura fixa, mantendo a proporção. */
export function scaledSize(image: SiteImage, fixed: { width?: number; height?: number }) {
  if (fixed.height !== undefined) {
    const height = fixed.height;
    return { width: Math.max(1, Math.round((height * image.width) / image.height)), height };
  }
  const width = fixed.width ?? image.width;
  return { width, height: Math.max(1, Math.round((width * image.height) / image.width)) };
}

const cityList = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });

/** "Imóveis em A, B e C", ou vazio sem cidades. */
export function citiesText(cities: string[]): string {
  return cities.length > 0 ? `Imóveis em ${cityList.format(cities)}` : "";
}

/** Página do site público que aparece no menu. */
export interface SitePage {
  /** Identificador usado para marcar a página atual. */
  id: string;
  href: string;
  label: string;
}

/**
 * Páginas do menu. Só entram as que existem: uma página institucional sem
 * dados responde 404 e não aparece aqui (ADR-008). "Anuncie seu imóvel" (#210)
 * existe em toda instalação: é um formulário, não depende de dados.
 */
export function sitePages(identity: SiteIdentity): SitePage[] {
  const pages: SitePage[] = [{ id: "imoveis", href: "/", label: "Imóveis" }];
  if (identity.hasNeighborhoods) pages.push({ id: "bairros", href: "/bairros", label: "Bairros" });
  if (identity.aboutText) pages.push({ id: "sobre", href: "/sobre", label: "Sobre" });
  if (identity.teamSize >= 2) pages.push({ id: "equipe", href: "/equipe", label: "Equipe" });
  pages.push({ id: "anuncie", href: OWNER_LEAD_PATH, label: "Anuncie seu imóvel" });
  if (hasContact(identity)) pages.push({ id: "contato", href: "/contato", label: "Contato" });
  return pages;
}

export const SOCIAL_ICONS: Record<SocialNetwork, IconName> = {
  instagram: "instagram",
  facebook: "facebook",
  youtube: "youtube",
};

function Logo({ identity, height }: { identity: SiteIdentity; height: number }): JSX.Element {
  if (!identity.logo) return "";
  // Versão de 128 px de altura (2x a exibida), num quadrado branco: legível no modo escuro.
  const logo = logoImage(IDENTITY_PREFIX, identity.logo, height);
  return (
    <span class="logo-tile">
      <img
        src={logo.src}
        width={logo.width}
        height={logo.height}
        alt={`Logotipo de ${identity.name}`}
      />
    </span>
  );
}

/** Entrada do painel no menu do site; sem sessão, /painel leva a /entrar. */
export const STAFF_LINK = { href: "/painel", label: "Área do corretor" } as const;

/**
 * Menu do site: lista de links, com a página atual marcada, e no fim o link
 * discreto para o painel. Ele é igual para todos os visitantes, sem depender
 * de sessão, para a página pública continuar igual para todos (#90).
 */
function NavLinks({ pages, current }: { pages: SitePage[]; current: string }): JSX.Element {
  return (
    <>
      {pages.map((page) =>
        page.id === current ? (
          <a href={page.href} aria-current="page" safe>
            {page.label}
          </a>
        ) : (
          <a href={page.href} safe>
            {page.label}
          </a>
        ),
      )}
      <a class="nav-staff" href={STAFF_LINK.href} rel="nofollow">
        {STAFF_LINK.label}
      </a>
    </>
  );
}

/** Cabeçalho do site público: faixa com as cidades, logotipo, nome, menu e WhatsApp. */
export function SiteHeader({
  identity,
  current,
}: {
  identity: SiteIdentity;
  current: string;
}): JSX.Element {
  const cities = citiesText(identity.cities);
  const pages = sitePages(identity);
  return (
    <header class="site-top">
      {cities || identity.whatsapp ? (
        <div class="hdr-band">
          <div class="wrap">
            <span class="hdr-cities" safe>
              {cities}
            </span>
            {identity.whatsapp ? (
              <a
                class="only-wide"
                href={whatsappUrl(identity.whatsapp)}
                rel="noopener noreferrer"
                safe
              >
                {`WhatsApp ${formatWhatsapp(identity.whatsapp)}`}
              </a>
            ) : (
              ""
            )}
          </div>
        </div>
      ) : (
        ""
      )}
      <div class="hdr-bar">
        <div class="wrap">
          <a class="brand" href="/">
            <Logo identity={identity} height={38} />
            <span class="brand-name" safe>
              {identity.name}
            </span>
          </a>
          <nav class="hdr-nav" aria-label="Principal">
            <NavLinks pages={pages} current={current} />
          </nav>
          {identity.whatsapp ? (
            <a
              class="btn btn-primary btn-sm hdr-cta"
              href={whatsappUrl(identity.whatsapp)}
              rel="noopener noreferrer"
            >
              <Icon name="chat" />
              WhatsApp
            </a>
          ) : (
            ""
          )}
          <details class="menu">
            <summary aria-label="Abrir menu">
              <Icon name="menu" />
            </summary>
            <nav class="menu-panel" aria-label="Principal">
              <NavLinks pages={pages} current={current} />
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}

/** Rodapé grafite: nome, cidades, CRECI, menu, WhatsApp e redes sociais. */
/**
 * Selo do projeto no rodapé (ADR-015, exceção do logo no site instalado). O
 * símbolo é servido pela própria instalação, e o `rel` não leva o endereço do
 * site ao destino.
 */
function ProjectBadge(): JSX.Element {
  return (
    <a class="ftr-badge" href={PROJECT_PAGE_URL} rel="nofollow noopener noreferrer">
      <img src={assetUrl("/assets/project-symbol.svg")} width="20" height="20" alt="" />
      <span>Feito com Imobiliária Aberta · software livre</span>
    </a>
  );
}

export function SiteFooter({ identity }: { identity: SiteIdentity }): JSX.Element {
  const cities = citiesText(identity.cities);
  const pages = sitePages(identity);
  const networks = SOCIAL_KEYS.filter((network) => identity.social[network]);
  const hasContact = Boolean(identity.whatsapp) || networks.length > 0;
  const year = new Date().getFullYear();
  return (
    <footer class="ftr">
      <div class="wrap">
        <div class="stack ftr-about">
          <a class="brand" href="/">
            <Logo identity={identity} height={38} />
            <span class="brand-name" safe>
              {identity.name}
            </span>
          </a>
          {cities ? <p safe>{`${cities}.`}</p> : ""}
          {identity.creci ? (
            <p class="ftr-creci" safe>
              {formatCreci(identity.creci)}
            </p>
          ) : (
            ""
          )}
        </div>
        <div>
          <h2 class="ftr-h">Navegação</h2>
          <ul>
            {pages.map((page) => (
              <li>
                <a href={page.href} safe>
                  {page.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
        {hasContact ? (
          <div class="stack ftr-contact">
            <h2 class="ftr-h">Fale com a gente</h2>
            {identity.whatsapp ? (
              <ul>
                <li>
                  <a href={whatsappUrl(identity.whatsapp)} rel="noopener noreferrer">
                    <Icon name="chat" />
                    <span safe>{`WhatsApp ${formatWhatsapp(identity.whatsapp)}`}</span>
                  </a>
                </li>
              </ul>
            ) : (
              ""
            )}
            {networks.length > 0 ? (
              <ul class="soc">
                {networks.map((network) => (
                  <li>
                    <a
                      href={identity.social[network]}
                      rel="noopener noreferrer me"
                      aria-label={SOCIAL_NETWORKS[network].label}
                    >
                      <Icon name={SOCIAL_ICONS[network]} />
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              ""
            )}
          </div>
        ) : (
          ""
        )}
        <div class="ftr-bottom">
          <span safe>{`© ${year} ${identity.name}`}</span>
          <a href="/privacidade">Privacidade</a>
          <ProjectBadge />
        </div>
      </div>
    </footer>
  );
}

/** Faixa do corretor: foto profissional, convite e WhatsApp. Some sem foto e sem WhatsApp. */
export function AgentBand({ identity }: { identity: SiteIdentity }): JSX.Element {
  const { portrait, whatsapp } = identity;
  if (!portrait && !whatsapp) return "";
  const photo = portrait ? portraitImage(IDENTITY_PREFIX, portrait, 80) : undefined;
  return (
    <section class="agent-band" aria-labelledby="fale-direto">
      <div class="stack">
        <div class="who">
          {photo ? (
            <img
              class="avatar av-80"
              src={photo.src}
              srcset={photo.srcset}
              sizes="80px"
              width={photo.width}
              height={photo.height}
              alt={`Foto de ${identity.name}`}
              loading="lazy"
            />
          ) : (
            ""
          )}
          <h2 id="fale-direto" class="who-name" safe>
            {identity.name}
          </h2>
        </div>
        <p class="t2">
          Fale direto pelo WhatsApp: mandamos fotos extras, vídeo e marcamos a visita no horário que
          for melhor para você.
        </p>
      </div>
      {whatsapp ? (
        <div class="row">
          <a class="btn btn-primary" href={whatsappUrl(whatsapp)} rel="noopener noreferrer">
            <Icon name="chat" />
            Conversar no WhatsApp
          </a>
          <span class="t2 num" safe>
            {formatWhatsapp(whatsapp)}
          </span>
          {identity.teamSize >= 2 ? (
            <a class="btn btn-secondary" href="/equipe">
              <Icon name="users" />
              Conheça a equipe
            </a>
          ) : (
            ""
          )}
        </div>
      ) : (
        ""
      )}
    </section>
  );
}

/**
 * Link para o assistente de busca de um marketplace (ADR-026 §8, #302), com o
 * nome dele: o visitante precisa saber que a busca é de outro site e inclui
 * imóveis de outros anunciantes. É só um link: nada é carregado de fora.
 */
export function AssistantInvite({ link }: { link: AssistantLink | null }): JSX.Element {
  if (!link) return "";
  return (
    <aside class="box-soft invite assistant-invite" aria-label="Busca em um marketplace">
      <div class="stack">
        <b safe>{`Busque também com o assistente de ${link.name}`}</b>
        <span class="t2 small">
          É uma busca com inteligência artificial, fora deste site, que inclui imóveis de outros
          anunciantes.
        </span>
      </div>
      <a class="btn btn-secondary" href={link.url} rel="noopener noreferrer" data-assistant-link>
        <Icon name="search" />
        <span safe>{`Abrir o assistente de ${link.name}`}</span>
      </a>
    </aside>
  );
}

/** Estado vazio: ícone, título, frase e ações. */
export function EmptyState({
  icon,
  title,
  heading = "h2",
  children,
}: PropsWithChildren<{ icon: IconName; title: string; heading?: "h1" | "h2" }>): JSX.Element {
  return (
    <div class="empty">
      <span class="ic">
        <Icon name={icon} size={28} />
      </span>
      {heading === "h1" ? <h1 safe>{title}</h1> : <h2 safe>{title}</h2>}
      {children}
    </div>
  );
}

/** Página que não existe (ou uma página institucional sem dados): 404 com caminho de volta. */
export function NotFoundContent(): JSX.Element {
  return (
    <div class="wrap page-body stack not-found">
      <p class="eyebrow">Erro 404</p>
      <h1>Não achamos esta página</h1>
      <p class="t2">O endereço pode ter mudado. Os imóveis continuam aqui:</p>
      <div class="row">
        <a class="btn btn-primary" href="/">
          Ver os imóveis
        </a>
      </div>
    </div>
  );
}

/** Página que explica a demonstração (src/routes/demo.tsx); só existe com DEMO_MODE. */
export const DEMO_PATH = "/demonstracao";

/** Aviso no topo de todas as páginas do site de demonstração (ADR-017). */
function DemoNotice(): JSX.Element {
  return (
    <aside class="demo-bar" aria-label="Site de demonstração">
      <div class="wrap">
        <p>
          <b>Site de demonstração.</b> Imobiliária e imóveis fictícios, com fotos geradas por IA. Os
          formulários não enviam nada. <a href={DEMO_PATH}>Conheça o painel</a>
        </p>
      </div>
    </aside>
  );
}

/** Página do site público: cabeçalho, conteúdo e rodapé no Layout. */
export function PublicPage({
  identity,
  title,
  current,
  ogImage,
  meta,
  scripts,
  children,
}: PropsWithChildren<{
  identity: SiteIdentity;
  title: string;
  current: string;
  ogImage?: string | undefined;
  meta?: PageMeta | undefined;
  scripts?: string[];
}>): JSX.Element {
  return (
    <Layout
      title={title}
      ogImage={ogImage}
      meta={meta}
      scripts={scripts}
      appearance={identity.appearance}
      theme={identity.theme}
    >
      <a class="skip" href="#conteudo">
        Pular para o conteúdo
      </a>
      {identity.demo ? <DemoNotice /> : ""}
      <SiteHeader identity={identity} current={current} />
      <main id="conteudo" class="site-main">
        {children}
      </main>
      <SiteFooter identity={identity} />
    </Layout>
  );
}
