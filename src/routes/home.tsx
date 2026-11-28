import type { FastifyInstance } from "fastify";
import { Layout } from "../views/layout.js";

export interface HomeOptions {
  siteName: string;
}

export async function homeRoutes(app: FastifyInstance, opts: HomeOptions): Promise<void> {
  app.get("/", async (_request, reply) => {
    const html = await (
      <Layout title={opts.siteName}>
        <main>
          <h1 safe>{opts.siteName}</h1>
          <p>Instalação em configuração.</p>
        </main>
      </Layout>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
}
