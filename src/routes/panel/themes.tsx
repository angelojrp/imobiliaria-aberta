import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { SiteSettings } from "../../site/settings.js";
import { MAX_THEME_ZIP_BYTES } from "../../themes/archive.js";
import { ThemeFolderError, type ThemeInstaller } from "../../themes/install.js";
import { readThemeFile, type ThemeProblem } from "../../themes/reader.js";
import {
  ConfirmContent,
  PanelHead,
  PanelPage,
  type PanelShell,
  panelShell,
} from "../../views/panel.js";
import {
  ThemeInstallClosed,
  ThemeReview,
  ThemeUpload,
  ZIP_TOO_BIG,
} from "../../views/theme-install.js";
import { removeThemeConfirmation, THEME_INSTALL_PATH, themeFolderUrl } from "../../views/themes.js";
import { mimeOf } from "../theme.js";
import { requireOwner } from "./context.js";
import { UPLOAD_ERRORS } from "./site.js";
import { isDiskUpload } from "./upload.js";

const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);
const UploadBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    /** Arquivo do multipart: a forma é conferida em isDiskUpload. */
    tema: Type.Optional(Type.Unknown()),
  },
  { additionalProperties: false },
);
const TokenParams = Type.Object({ token: Type.String({ pattern: "^[0-9a-f]{32}$" }) });
const FolderQuery = Type.Object(
  { pasta: Type.String({ minLength: 1, maxLength: 255 }) },
  { additionalProperties: false },
);

const IDENTITY = { href: "/painel/site", label: "Identidade do site" };

export interface ThemeInstallRoutesOptions {
  site: SiteSettings;
  installer: ThemeInstaller;
}

/**
 * Instalar, atualizar e remover temas de fora por ZIP (/painel/site/temas, ADR-030, #594).
 * Só o dono, e só com a instalação aberta: com THEMES_INSTALL=false, sem pasta gravável ou
 * na demonstração, nenhuma ação passa, mesmo sem a tela.
 */
export const themeInstallRoutes: FastifyPluginAsyncTypebox<ThemeInstallRoutesOptions> = async (
  app,
  { site, installer },
) => {
  const page = async (
    request: FastifyRequest,
    reply: FastifyReply,
    status: number,
    title: string,
    content: (shell: PanelShell) => JSX.Element,
  ) => {
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title={title} current="configuracoes">
        {content(shell)}
      </PanelPage>
    );
    return reply.code(status).type("text/html; charset=utf-8").send(html);
  };

  const uploadPage = (
    request: FastifyRequest,
    reply: FastifyReply,
    status = 200,
    problems?: readonly ThemeProblem[],
  ) =>
    page(request, reply, status, "Instalar tema", (shell) => (
      <>
        <PanelHead title="Instalar tema" back={IDENTITY} />
        <ThemeUpload csrf={shell.csrf} problems={problems} />
      </>
    ));
  const refuse = (request: FastifyRequest, reply: FastifyReply, status: number, message: string) =>
    uploadPage(request, reply, status, [{ file: null, message }]);

  // Sem âncora: o aviso fica no topo, e quem volta o vê na primeira tela.
  const back = (reply: FastifyReply, notice: string) =>
    reply.redirect(`${IDENTITY.href}?aviso=${notice}`, 303);

  app.addHook("onRequest", requireOwner);
  // A trava vem antes da leitura do corpo: nem o arquivo chega ao disco.
  app.addHook("onRequest", async (request, reply) => {
    const status = await installer.status();
    if (status.open) return;
    const locked = status.cause === "locked" || status.cause === "demo";
    const code = request.method === "GET" ? 200 : locked ? 403 : 409;
    return page(request, reply, code, "Instalar tema", () => (
      <>
        <PanelHead title="Instalar tema" back={IDENTITY} />
        <ThemeInstallClosed status={status} />
      </>
    ));
  });

  app.setErrorHandler(async (error, request, reply) => {
    if (error instanceof ThemeFolderError) {
      request.log.error({ err: error.cause }, "temas: falha ao gravar na pasta dos temas");
      return refuse(request, reply, 500, error.message);
    }
    // Limites do multipart estourados antes do handler.
    const code = (error as { code?: string }).code ?? "";
    if (!Object.hasOwn(UPLOAD_ERRORS, code)) throw error;
    request.log.info({ code }, "temas: envio recusado pelos limites");
    return refuse(request, reply, 413, "Não foi possível ler o envio. Escolha um só arquivo ZIP.");
  });

  app.get("/instalar", async (request, reply) => uploadPage(request, reply));

  app.post(
    "/enviar",
    {
      schema: { body: UploadBody },
      config: {
        uploadToDisk: true,
        // Sem throwFileSizeLimit, o envio grande é cortado (truncated), e a tela diz o limite.
        multipartOptions: {
          limits: { fileSize: MAX_THEME_ZIP_BYTES, files: 1 },
          throwFileSizeLimit: false,
        },
      },
    },
    async (request, reply) => {
      const upload = request.body.tema;
      // Sem arquivo escolhido, o navegador manda uma parte vazia sem nome.
      if (!isDiskUpload(upload) || upload.filename === "") {
        return refuse(request, reply, 400, "Escolha o arquivo .zip do tema.");
      }
      if (upload.truncated) return refuse(request, reply, 400, ZIP_TOO_BIG);
      const result = await installer.receive(upload.path);
      if (!result.ok) {
        request.log.info({ problems: result.problems.length }, "temas: ZIP recusado");
        return uploadPage(request, reply, 400, result.problems);
      }
      return reply.redirect(`${THEME_INSTALL_PATH}/envio/${result.token}`, 303);
    },
  );

  app.get("/envio/:token", { schema: { params: TokenParams } }, async (request, reply) => {
    const { token } = request.params;
    const staged = await installer.staged(token);
    if (!staged) return back(reply, "tema-expirado");
    const title = staged.installed ? "Atualizar tema" : "Instalar tema";
    return page(request, reply, 200, title, (shell) => (
      <>
        <PanelHead title={title} back={IDENTITY} />
        <ThemeReview staged={staged} token={token} csrf={shell.csrf} />
      </>
    ));
  });

  // Só a miniatura já conferida; nenhum outro arquivo do envio sai antes da confirmação.
  app.get(
    "/envio/:token/miniatura",
    { schema: { params: TokenParams } },
    async (request, reply) => {
      const theme = (await installer.staged(request.params.token))?.theme;
      const file = theme?.files.find(({ path }) => path === theme.preview);
      const data = theme && file && (await readThemeFile(theme, file));
      if (!file || !data) return reply.callNotFound();
      return reply.type(mimeOf(file.path)).header("cache-control", "private, no-store").send(data);
    },
  );

  app.post(
    "/envio/:token/instalar",
    { schema: { params: TokenParams, body: CsrfBody } },
    async (request, reply) => {
      const result = await installer.confirm(request.params.token);
      if (result.status === "missing") return back(reply, "tema-expirado");
      if (result.status === "refused") return uploadPage(request, reply, 400, result.problems);
      const { id, version } = result.theme.sheet;
      request.log.info({ theme: id, version, status: result.status }, "temas: tema instalado");
      return back(reply, result.status === "updated" ? "tema-atualizado" : "tema-instalado");
    },
  );

  app.post(
    "/envio/:token/descartar",
    { schema: { params: TokenParams, body: CsrfBody } },
    async (request, reply) => {
      await installer.discard(request.params.token);
      return back(reply, "tema-cancelado");
    },
  );

  // Confirmação antes de remover, para quem navega sem JavaScript (com ele, um <dialog>).
  app.get("/excluir", { schema: { querystring: FolderQuery } }, async (request, reply) => {
    const { pasta } = request.query;
    const { themes, refused } = await app.themes.catalog();
    const accepted = themes.find((item) => item.origin === "external" && item.folder === pasta);
    const broken = refused.find((item) => item.origin === "external" && item.folder === pasta);
    if (!accepted && !broken) return back(reply, "tema-ausente");
    const name = accepted?.sheet.name ?? broken?.name ?? pasta;
    return page(request, reply, 200, "Remover tema", (shell) => (
      <ConfirmContent
        {...removeThemeConfirmation(name)}
        action={themeFolderUrl("remover", pasta)}
        csrf={shell.csrf}
        cancelHref={IDENTITY.href}
      />
    ));
  });

  app.post(
    "/remover",
    { schema: { querystring: FolderQuery, body: CsrfBody } },
    async (request, reply) => {
      const result = await installer.remove(
        request.query.pasta,
        async () => (await site.identity()).themeId,
      );
      if (result === "missing") return back(reply, "tema-ausente");
      if (result === "chosen") return back(reply, "tema-em-uso");
      request.log.info("temas: tema removido");
      return back(reply, "tema-removido");
    },
  );
};
