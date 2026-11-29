import fastifyMultipart from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import type { Auth } from "../../auth/auth.js";
import { authHeaders, forwardSetCookies, loadPanelContext } from "../../auth/fastify.js";
import { listPasskeys } from "../../auth/users.js";
import { MAX_PHOTO_BYTES, MAX_PHOTOS_PER_UPLOAD } from "../../catalog/photos.js";
import type { Database } from "../../db/client.js";
import type { MediaStorage } from "../../media/storage.js";
import type { SiteSettings } from "../../site/settings.js";
import { INSTALLED_VERSION, type UpdateChecker } from "../../updates/releases.js";
import { ActionButton, Notice } from "../../views/forms.js";
import { Layout } from "../../views/layout.js";
import { InstalledVersion, UpdateNotice } from "../../views/updates.js";
import { attributeRoutes } from "./attributes.js";
import { catalogRoutes } from "./catalog.js";
import { panelOf, ROLE_LABELS } from "./context.js";
import { securityRoutes } from "./security.js";
import { siteRoutes } from "./site.js";
import { teamPanelRoutes } from "./team.js";

export interface PanelOptions {
  db: Database;
  auth: Auth;
  site: SiteSettings;
  storage: MediaStorage;
  updates: UpdateChecker;
}

/**
 * Painel em /painel. Toda rota registrada aqui dentro exige sessão válida
 * (bloqueio por padrão) e, em métodos que alteram dados, o token CSRF.
 */
export async function panelRoutes(app: FastifyInstance, opts: PanelOptions): Promise<void> {
  const { db, auth, site, storage, updates } = opts;
  app.decorateRequest("panel", null);

  app.addHook("onRequest", async (_request, reply) => {
    reply.header("cache-control", "no-store");
  });

  // Sessão conferida no onRequest, antes de qualquer validação ou leitura do corpo.
  app.addHook("onRequest", async (request, reply) => {
    const context = await loadPanelContext(auth, request, reply);
    if (!context) {
      if (request.method === "GET") return reply.redirect("/entrar", 303);
      return reply
        .code(401)
        .type("text/plain; charset=utf-8")
        .send("Sessão inválida ou encerrada.");
    }
    request.panel = context;
  });

  // Envio de fotos (multipart). Registrado antes do hook de CSRF: o token do
  // formulário vem no corpo, que precisa estar lido quando o CSRF é conferido.
  // Só roda depois da sessão conferida, e os limites cortam o envio no meio.
  await app.register(fastifyMultipart, {
    attachFieldsToBody: "keyValues",
    limits: {
      fileSize: MAX_PHOTO_BYTES,
      files: MAX_PHOTOS_PER_UPLOAD,
      fields: 5,
      fieldSize: 1000,
      fieldNameSize: 100,
      parts: MAX_PHOTOS_PER_UPLOAD + 5,
      headerPairs: 100,
    },
    // Guarda o nome só para a mensagem de erro; o arquivo nunca é salvo com ele.
    async onFile(part) {
      const data = await part.toBuffer();
      (part as unknown as { value: unknown }).value = { filename: part.filename, data };
    },
  });

  // CSRF antes da validação do corpo: requisição sem token recebe 403, nunca 400.
  app.addHook("preValidation", (request, reply, done) => {
    if (request.method === "GET" || request.method === "HEAD") return done();
    app.csrfProtection(request, reply, done);
  });

  app.get("/", async (request, reply) => {
    const { user } = panelOf(request);
    const hasPasskey = (await listPasskeys(db, user.id)).length > 0;
    const siteName = (await site.identity()).name;
    // Só o dono atualiza o site, então só ele dispara a consulta e vê o aviso.
    const updateStatus = user.role === "owner" ? await updates.status() : undefined;
    const html = (
      <Layout title={`Painel · ${siteName}`}>
        <main>
          <h1 safe>{siteName}</h1>
          <p>
            Olá, <span safe>{user.name}</span> ({ROLE_LABELS[user.role]}).
          </p>
          {updateStatus ? <UpdateNotice status={updateStatus} /> : ""}
          <Notice
            message={
              hasPasskey
                ? undefined
                : "Cadastre uma passkey em Segurança para entrar sem esperar o e-mail."
            }
          />
          <nav>
            <a href="/painel/imoveis">Imóveis</a>
            {user.role === "owner" ? (
              <>
                {" · "}
                <a href="/painel/site">Site</a>
              </>
            ) : (
              ""
            )}
            {" · "}
            <a href="/painel/seguranca">Segurança</a>
          </nav>
          <ActionButton action="/painel/sair" csrf={reply.generateCsrf()} label="Sair" />
        </main>
        <InstalledVersion version={updateStatus?.installed ?? INSTALLED_VERSION} />
      </Layout>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });

  app.post("/sair", async (request, reply) => {
    const result = await auth.api.signOut({ headers: authHeaders(request), returnHeaders: true });
    forwardSetCookies(reply, result.headers);
    return reply.redirect("/entrar?saiu=1", 303);
  });

  await app.register(securityRoutes, { db, auth, site, prefix: "/seguranca" });
  await app.register(catalogRoutes, { db, site, storage, prefix: "/imoveis" });
  await app.register(attributeRoutes, { db, site, prefix: "/imoveis/campos" });
  await app.register(siteRoutes, { db, site, storage, prefix: "/site" });
  await app.register(teamPanelRoutes, { db, storage, prefix: "/site/equipe" });
}
