import fs from 'node:fs';
import path from 'node:path';
import { createDbClient } from './client';
import { loadLocalEnvFiles } from './env';

const MIGRATION_LOCK_KEY = 42081001;

async function runMigrations() {
  loadLocalEnvFiles();
  const sql = createDbClient();

  try {
    await sql`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY});`;

    await sql`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `;
    await sql`ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;`;

    const migrationsDir = path.resolve(import.meta.dirname, 'migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    const appliedRows = await sql<{ filename: string }[]>`
      SELECT filename FROM schema_migrations;
    `;
    const applied = new Set(appliedRows.map((r) => r.filename));

    for (const file of files) {
      if (applied.has(file)) {
        console.info(`[migrate] skip already applied: ${file}`);
        continue;
      }
      const fullPath = path.join(migrationsDir, file);
      const ddl = fs.readFileSync(fullPath, 'utf8');
      console.info(`[migrate] applying: ${file}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(ddl);
        await tx.unsafe(
          'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING;',
          [file]
        );
      });
      console.info(`[migrate] applied: ${file}`);
    }

    console.info('[migrate] all migrations complete.');
  } finally {
    await sql`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY});`.catch(() => {});
    await sql.end({ timeout: 5 });
  }
}

runMigrations().catch((err) => {
  console.error('[migrate] failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
