import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";

// O pacote do navegador não exporta o bundle UMD; o caminho parte da entrada CommonJS
// (node_modules/@simplewebauthn/browser/script/index.js).
const browserPackageRoot = dirname(
  dirname(createRequire(import.meta.url).resolve("@simplewebauthn/browser")),
);

/** Arquivo na pasta assets/ da raiz do projeto, válido em src/ (tsx) e em dist/ (build). */
const projectAsset = (name: string) =>
  fileURLToPath(new URL(`../../assets/${name}`, import.meta.url));

const JS = "text/javascript; charset=utf-8";

/**
 * Arquivos publicados em /assets, lidos uma vez na montagem. Sem scripts nem
 * estilos inline (CSP). A ordem importa: um arquivo que cita outro (o CSS cita
 * a fonte) vem depois dele, para receber o endereço versionado.
 */
const SOURCES: [url: string, file: string, type: string][] = [
  [
    "/assets/simplewebauthn-browser.js",
    join(browserPackageRoot, "dist/bundle/index.umd.min.js"),
    JS,
  ],
  ["/assets/passkey.js", projectAsset("passkey.js"), JS],
  // Redução das fotos antes do envio, na página do imóvel.
  ["/assets/photos.js", projectAsset("photos.js"), JS],
  // Municípios da UF e busca no formulário do imóvel (#163, melhoria progressiva).
  ["/assets/municipios.js", projectAsset("municipios.js"), JS],
  // "Usar onde estou" na aba Localização do imóvel (#527, melhoria progressiva).
  ["/assets/localizacao.js", projectAsset("localizacao.js"), JS],
  // Aviso de alterações não salvas nas abas da edição do imóvel (#251, melhoria progressiva).
  ["/assets/edicao.js", projectAsset("edicao.js"), JS],
  // Carrossel e lightbox da página do imóvel (melhoria progressiva, #21).
  ["/assets/galeria.js", projectAsset("galeria.js"), JS],
  // Barra fixa do anúncio no celular, escondida com o botão do topo na tela (#614).
  ["/assets/barra-contato.js", projectAsset("barra-contato.js"), JS],
  // Abas Fotos / Vídeo / Tour 360° e reprodução sob demanda (melhoria progressiva, #173).
  ["/assets/midia.js", projectAsset("midia.js"), JS],
  // Arrastar os cartões do quadro de etapas dos contatos (melhoria progressiva, #170).
  ["/assets/etapas.js", projectAsset("etapas.js"), JS],
  // "Responder no WhatsApp" direto na conversa, com a resposta registrada (melhoria progressiva, #274).
  ["/assets/responder.js", projectAsset("responder.js"), JS],
  // Confirmação antes de excluir num <dialog> (painel, melhoria progressiva).
  ["/assets/confirmar.js", projectAsset("confirmar.js"), JS],
  // Leva ao primeiro campo com erro depois de um envio recusado (#274, melhoria progressiva).
  ["/assets/erros.js", projectAsset("erros.js"), JS],
  // Aviso de sucesso do painel que some sozinho, sem perder a posição da página (#274).
  ["/assets/avisos.js", projectAsset("avisos.js"), JS],
  // Botão "Copiar" do endereço do mapa do site (#152, melhoria progressiva).
  ["/assets/copiar.js", projectAsset("copiar.js"), JS],
  // Tela Divulgar: abas, copiar, compartilhar e imagens no canvas (melhoria progressiva, #172).
  ["/assets/divulgar.js", projectAsset("divulgar.js"), JS],
  // Painel instalável (#233): registro do service worker e botão de instalar (melhoria progressiva).
  ["/assets/aplicativo.js", projectAsset("aplicativo.js"), JS],
  // Avisos no celular (#234): ativa, confere e desfaz a inscrição do navegador (melhoria progressiva).
  ["/assets/avisos-celular.js", projectAsset("avisos-celular.js"), JS],
  // Ficha A4 para imprimir e botão de imprimir (#155, melhoria progressiva).
  ["/assets/ficha.js", projectAsset("ficha.js"), JS],
  // Ferramenta de busca para agentes do navegador (WebMCP, experimento da #295).
  ["/assets/webmcp.js", projectAsset("webmcp.js"), JS],
  ["/assets/ficha.css", projectAsset("ficha.css"), "text/css; charset=utf-8"],
  // Sistema visual (ADR-008): fonte, ícones e CSS base.
  ["/assets/fonts/figtree.woff2", projectAsset("fonts/figtree.woff2"), "font/woff2"],
  ["/assets/icones.svg", projectAsset("icones.svg"), "image/svg+xml"],
  // Símbolo do projeto, do selo do rodapé (ADR-015): cópia de site/brand/symbol-white.svg.
  ["/assets/project-symbol.svg", projectAsset("project-symbol.svg"), "image/svg+xml"],
  // Miniatura do Reto na escolha do tema (ADR-030): ele não tem pasta em themes/.
  ["/assets/tema-reto.jpg", projectAsset("tema-reto.jpg"), "image/jpeg"],
  ["/assets/site.css", projectAsset("site.css"), "text/css; charset=utf-8"],
];

interface Asset {
  content: Buffer;
  type: string;
  /** Hash do conteúdo: vai no endereço (?v=) para o cache longo nunca servir versão velha. */
  version: string;
}

const hashOf = (content: Buffer) => createHash("sha256").update(content).digest("hex").slice(0, 12);

function loadAssets(): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  for (const [url, file, type] of SOURCES) {
    let content = readFileSync(file);
    if (type.startsWith("text/css")) {
      // Referências a outros assets ganham a versão de cada um.
      const css = content
        .toString("utf8")
        .replace(/url\((\/assets\/[^)?#\s]+)\)/g, (match, path) => {
          const target = assets.get(path);
          return target ? `url(${path}?v=${target.version})` : match;
        });
      content = Buffer.from(css, "utf8");
    }
    assets.set(url, { content, type, version: hashOf(content) });
  }
  return assets;
}

const ASSETS = loadAssets();

/** Endereço de um asset com a versão do conteúdo, para usar nas páginas. */
export function assetUrl(path: string): string {
  const asset = ASSETS.get(path);
  if (!asset) throw new Error(`Asset desconhecido: ${path}`);
  return `${path}?v=${asset.version}`;
}

/** Scripts das telas que usam passkey (entrada e Segurança). */
export const PASSKEY_SCRIPTS = ["/assets/simplewebauthn-browser.js", "/assets/passkey.js"];

/** Cache do endereço com a versão atual do conteúdo e o dos outros. */
export const ONE_YEAR = "public, max-age=31536000, immutable";
const ONE_HOUR = "public, max-age=3600";

export async function assetRoutes(app: FastifyInstance): Promise<void> {
  for (const [url, asset] of ASSETS) {
    app.get(url, async (request, reply) => {
      // Só o endereço com a versão atual vai para o cache longo.
      const { v } = request.query as { v?: unknown };
      return reply
        .type(asset.type)
        .header("cache-control", v === asset.version ? ONE_YEAR : ONE_HOUR)
        .send(asset.content);
    });
  }
}
