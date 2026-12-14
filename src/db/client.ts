import postgres, { type Sql } from 'postgres';

declare global {
  var __orgSql: Sql | undefined;
}

function resolveSslOption(connectionString: string): false | 'require' {
  const parsed = new URL(connectionString);
  const sslMode = parsed.searchParams.get('sslmode');
  if (sslMode === 'disable') return false;

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return false;
  }
  return 'require';
}

export function createDbClient(databaseUrl?: string): Sql {
  if (typeof window !== 'undefined') {
    throw new Error('Database client cannot be initialized in a browser runtime');
  }
  const url = databaseUrl ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not configured');
  }

  const poolMax = process.env.NODE_ENV === 'production' ? 3 : 5;
  return postgres(url, {
    prepare: false, // Mandatory for Supabase Supavisor transaction mode (port 6543)
    max: poolMax, // Supavisor transaction pooler supports concurrent queries without head-of-line blocking
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: resolveSslOption(url),
    connection: {
      statement_timeout: 15000,
    },
  });
}

export function getDb(): Sql {
  if (typeof window !== 'undefined') {
    throw new Error('getDb() cannot be called in a browser runtime');
  }
  if (!globalThis.__orgSql) {
    globalThis.__orgSql = createDbClient();
  }
  return globalThis.__orgSql;
}
