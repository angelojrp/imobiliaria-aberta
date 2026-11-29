import {
  formatWhatsapp,
  type SiteIdentity,
  type SiteImage,
  SOCIAL_KEYS,
  SOCIAL_NETWORKS,
  whatsappUrl,
} from "../site/settings.js";
import { logoImage, portraitImage } from "./images.js";

/** Prefixo das imagens da identidade (src/routes/identity.ts). */
const IDENTITY_PREFIX = "/identidade";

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

/** Cabeçalho do site público: logotipo, nome comercial e cidades de atuação. */
export function SiteHeader({ identity }: { identity: SiteIdentity }): JSX.Element {
  // Logotipo reduzido a 128 px de altura (2x os 64 px exibidos).
  const logo = identity.logo ? logoImage(IDENTITY_PREFIX, identity.logo, 64) : undefined;
  const cities = citiesText(identity.cities);
  return (
    <header class="site-header">
      <div class="brand">
        {logo ? (
          <img
            src={logo.src}
            width={logo.width}
            height={logo.height}
            alt={`Logotipo de ${identity.name}`}
          />
        ) : (
          ""
        )}
        <div>
          <h1 safe>{identity.name}</h1>
          {cities ? <p safe>{cities}</p> : ""}
        </div>
      </div>
    </header>
  );
}

/** Contato no site público: foto profissional, WhatsApp e redes sociais. */
export function SiteContact({ identity }: { identity: SiteIdentity }): JSX.Element {
  const { portrait, whatsapp, social } = identity;
  const networks = SOCIAL_KEYS.filter((network) => social[network]);
  if (!portrait && !whatsapp && networks.length === 0) return "";
  // Foto quadrada de 400 px (e 800 px em telas densas), exibida com 160 px.
  const photo = portrait ? portraitImage(IDENTITY_PREFIX, portrait, 160) : undefined;
  return (
    <footer class="site-contact">
      <h2>Contato</h2>
      {photo ? (
        <img
          src={photo.src}
          srcset={photo.srcset}
          sizes="160px"
          width={photo.width}
          height={photo.height}
          alt={`Foto de ${identity.name}`}
          loading="lazy"
        />
      ) : (
        ""
      )}
      {whatsapp ? (
        <p>
          <a href={whatsappUrl(whatsapp)} rel="noopener noreferrer" class="button">
            Conversar no WhatsApp
          </a>{" "}
          <span safe>{formatWhatsapp(whatsapp)}</span>
        </p>
      ) : (
        ""
      )}
      {networks.length > 0 ? (
        <ul class="social">
          {networks.map((network) => (
            <li>
              <a href={social[network]} rel="noopener noreferrer me">
                {SOCIAL_NETWORKS[network].label}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        ""
      )}
    </footer>
  );
}
