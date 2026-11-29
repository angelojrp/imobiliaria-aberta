import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { type Static, Type } from "typebox";
import type { Auth } from "../auth/auth.js";
import { sendAccessLink } from "../auth/links.js";
import {
  AlreadyInstalledError,
  installCodeMatches,
  installOwner,
  isInstalled,
} from "../auth/users.js";
import type { Database } from "../db/client.js";
import { CsrfField } from "../views/forms.js";
import { Layout } from "../views/layout.js";

const InstallBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    code: Type.String({ minLength: 1, maxLength: 200 }),
    name: Type.String({ minLength: 1, maxLength: 120 }),
    email: Type.String({ format: "email", maxLength: 255 }),
  },
  { additionalProperties: false },
);

export interface InstallerOptions {
  db: Database;
  auth: Auth;
  siteName: string;
  installCode: string | undefined;
}

function InstallForm({ csrf, error }: { csrf: string; error?: string }): JSX.Element {
  return (
    <form method="post" action="/instalar">
      <CsrfField token={csrf} />
      {error ? (
        <p role="alert" safe>
          {error}
        </p>
      ) : (
        ""
      )}
      <p>
        <label>
          Código de instalação <input name="code" required autocomplete="off" />
        </label>
      </p>
      <p>
        <label>
          Seu nome <input name="name" required maxlength="120" autocomplete="name" />
        </label>
      </p>
      <p>
        <label>
          Seu e-mail{" "}
          <input name="email" type="email" required maxlength="255" autocomplete="email" />
        </label>
      </p>
      <button type="submit">Criar acesso de dono</button>
    </form>
  );
}

/**
 * Instalador: cria o primeiro dono, mediante o código INSTALL_CODE, e envia o
 * link de primeiro acesso. Fecha de vez depois que o dono é criado.
 */
export const installerRoutes: FastifyPluginAsyncTypebox<InstallerOptions> = async (
  app,
  { db, auth, siteName, installCode },
) => {
  const title = `Instalação · ${siteName}`;

  const closed = () => (
    <Layout title={title}>
      <main>
        <h1>Instalação concluída</h1>
        <p>
          O acesso de dono já foi criado. <a href="/entrar">Entrar no painel</a>.
        </p>
      </main>
    </Layout>
  );

  const page = (body: JSX.Element) => (
    <Layout title={title}>
      <main>
        <h1>Instalação</h1>
        {body}
      </main>
    </Layout>
  );

  const noCode = () =>
    page(
      <p>
        Defina a variável de ambiente <code>INSTALL_CODE</code> no painel da hospedagem, com pelo
        menos 12 caracteres, e reinicie a aplicação. Depois volte a esta página.
      </p>,
    );

  app.get("/instalar", async (_request, reply) => {
    reply.type("text/html; charset=utf-8");
    if (await isInstalled(db)) return reply.code(404).send(await closed());
    if (!installCode) return reply.send(await noCode());
    return reply.send(await page(<InstallForm csrf={reply.generateCsrf()} />));
  });

  app.post(
    "/instalar",
    {
      schema: { body: InstallBody },
      attachValidation: true,
      preValidation: app.csrfProtection,
      config: { rateLimit: { max: 5, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      reply.type("text/html; charset=utf-8");
      if (await isInstalled(db)) return reply.code(404).send(await closed());
      if (!installCode) return reply.code(403).send(await noCode());
      const csrf = reply.generateCsrf();
      if (request.validationError) {
        const error = "Confira o nome e o e-mail informados.";
        return reply.code(400).send(await page(<InstallForm csrf={csrf} error={error} />));
      }
      const body = request.body as Static<typeof InstallBody>;
      if (!installCodeMatches(installCode, body.code)) {
        request.log.warn("instalador: código de instalação incorreto");
        const error = "Código de instalação incorreto.";
        return reply.code(403).send(await page(<InstallForm csrf={csrf} error={error} />));
      }
      try {
        await installOwner(db, { name: body.name, email: body.email });
      } catch (error) {
        if (error instanceof AlreadyInstalledError) return reply.code(404).send(await closed());
        throw error;
      }
      request.log.info("instalador: dono criado");
      await sendAccessLink(auth, request, body.email);
      return reply.send(
        await page(
          <p>
            Pronto. Enviamos um link de acesso para o e-mail informado. Abra-o neste aparelho para
            entrar no painel e cadastrar sua passkey.
          </p>,
        ),
      );
    },
  );
};
