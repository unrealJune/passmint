import { mkdirSync } from "node:fs";
import pg from "pg";
import { MIGRATIONS } from "./migrations.js";

/** The slice of a SQL client the app uses. Backed by node-postgres, or PGlite for dev and tests. */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export async function openDb(databaseUrl: string, dataDir: string): Promise<Db> {
  if (databaseUrl) {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
    return {
      async query<T>(sql: string, params?: unknown[]) {
        const result = await pool.query(sql, params as unknown[]);
        return result.rows as T[];
      },
      async exec(sql: string) {
        await pool.query(sql);
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  let lite: InstanceType<typeof PGlite>;
  if (dataDir === ":memory:") {
    lite = new PGlite();
  } else {
    mkdirSync(dataDir, { recursive: true });
    lite = new PGlite(`${dataDir}/pg`);
  }
  return {
    async query<T>(sql: string, params?: unknown[]) {
      const result = await lite.query<T>(sql, params as unknown[]);
      return result.rows;
    },
    async exec(sql: string) {
      await lite.exec(sql);
    },
    close: () => lite.close(),
  };
}

/** Applies every migration not yet recorded in schema_migrations, in order. */
export async function migrate(db: Db): Promise<void> {
  await db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
  );
  const done = new Set(
    (await db.query<{ version: number }>("SELECT version FROM schema_migrations")).map(
      (r) => r.version,
    ),
  );
  for (const [index, sql] of MIGRATIONS.entries()) {
    const version = index + 1;
    if (done.has(version)) continue;
    await db.exec(
      `BEGIN;\n${sql}\nINSERT INTO schema_migrations (version) VALUES (${version});\nCOMMIT;`,
    );
  }
}
