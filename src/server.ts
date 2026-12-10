import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";

// Sem top-level await: o carregador do Node.js gerenciado da hospedagem importa este
// arquivo com require(), e o Node.js não aceita require() de ESM com top-level await.
async function main() {
  const config = loadConfig();
  const { db, close } = createDb(config.DATABASE_URL);

  // Hospedagem compartilhada pode não oferecer terminal: as migrações rodam na inicialização.
  // Se falharem (ex.: DATABASE_URL errada), a aplicação abre em modo de manutenção, e o
  // instalador mostra o que corrigir, em vez de o processo encerrar sem explicação.
  let migrationError: unknown;
  if (config.MIGRATE_ON_START) {
    try {
      await runMigrations(db, {
        marketplaceUrl: config.MARKETPLACE_URL,
        identityProviderUrl: config.IDENTITY_PROVIDER_URL,
      });
    } catch (error) {
      migrationError = error;
      console.error(
        "Migrações falharam na inicialização: site em modo de manutenção. Veja /instalar.",
        error,
      );
    }
  }

  const app = await buildApp({ config, db, migrationError });
  app.addHook("onClose", async () => close());

  // Site de demonstração (ADR-017): carrega os dados fictícios antes de abrir a porta.
  // Um banco que não é da demonstração interrompe a inicialização, sem apagar nada.
  await app.demo?.start();

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      app.close().then(
        () => process.exit(0),
        () => process.exit(1),
      );
    });
  }

  await app.listen({ host: config.HOST, port: config.PORT });
  // Prazos dos dados de terceiros (ADR-011 §3): a primeira limpeza roda já na inicialização.
  if (migrationError === undefined) await app.retention.run();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
