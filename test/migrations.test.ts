import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.js";
import { appSettings } from "../src/db/schema.js";
import { testDatabaseUrl } from "./helpers.js";

describe("migrações", () => {
  const { db, close } = createDb(testDatabaseUrl());
  afterAll(() => close());

  it("criam a tabela app_settings, que aceita gravação e leitura", async () => {
    const key = `test-${Date.now()}`;
    await db.insert(appSettings).values({ key, value: "valor fictício" });

    const rows = await db.select().from(appSettings).where(sql`${appSettings.key} = ${key}`);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.value).toBe("valor fictício");
    await db.delete(appSettings).where(sql`${appSettings.key} = ${key}`);
  });
});
