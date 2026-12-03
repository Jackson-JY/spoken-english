import { mkdir, readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import postgres from 'postgres';
import { loadLocalEnvironment } from './environment.js';

export type QueryParams = readonly unknown[];
type QueryRunner = <T>(text: string, params?: QueryParams) => Promise<T[]>;

export interface DatabaseOptions {
  databaseUrl?: string;
  pgliteDir?: string;
  memory?: boolean;
  seed?: boolean;
}

export class SpokenDatabase {
  private constructor(
    public readonly driver: 'postgres' | 'pglite',
    private readonly runner: QueryRunner,
    private readonly transactionRunner: <T>(callback: (database: SpokenDatabase) => Promise<T>) => Promise<T>,
    private readonly closeRunner: () => Promise<void>,
  ) {}

  static async open(options: DatabaseOptions = {}): Promise<SpokenDatabase> {
    if (!options.memory) loadLocalEnvironment();
    const databaseUrl = options.memory ? undefined : options.databaseUrl ?? process.env.DATABASE_URL;
    let database: SpokenDatabase;
    if (databaseUrl) {
      const sql = postgres(databaseUrl, { max: 5, idle_timeout: 20, connect_timeout: 15 });
      const run: QueryRunner = async <T>(text: string, params: QueryParams = []) => {
        const result = await sql.unsafe(text, [...params] as never[]);
        return Array.from(result) as T[];
      };
      const runTransaction = async <T>(callback: (transactionDatabase: SpokenDatabase) => Promise<T>): Promise<T> => {
        return sql.begin((transaction) => {
          const transactionRun: QueryRunner = async <R>(text: string, params: QueryParams = []) => {
            const result = await transaction.unsafe(text, [...params] as never[]);
            return Array.from(result) as R[];
          };
          const nested = new SpokenDatabase('postgres', transactionRun, async (inner) => inner(database), async () => undefined);
          return callback(nested);
        }) as Promise<T>;
      };
      database = new SpokenDatabase('postgres', run, runTransaction, async () => { await sql.end({ timeout: 5 }); });
    } else {
      const dataDir = options.memory ? undefined : options.pgliteDir ?? process.env.PGLITE_DIR ?? './data/pglite';
      if (dataDir) await mkdir(dataDir, { recursive: true });
      const pglite = new PGlite(dataDir);
      await pglite.waitReady;
      const run: QueryRunner = async <T>(text: string, params: QueryParams = []) => {
        const result = await pglite.query<T>(text, [...params]);
        return result.rows;
      };
      database = new SpokenDatabase('pglite', run, async (callback) => {
        return pglite.transaction(async (transaction) => {
          const transactionRun: QueryRunner = async <T>(text: string, params: QueryParams = []) => {
            const result = await transaction.query<T>(text, [...params]);
            return result.rows;
          };
          const nested = new SpokenDatabase('pglite', transactionRun, async (inner) => inner(database), async () => undefined);
          return callback(nested);
        });
      }, async () => { await pglite.close(); });
    }
    try {
      await runMigrations(database);
      if (options.seed !== false) {
        const { seedDatabase } = await import('./seed.js');
        await seedDatabase(database);
      }
      return database;
    } catch (error) {
      await database.close();
      throw error;
    }
  }

  query<T = Record<string, unknown>>(text: string, params: QueryParams = []): Promise<T[]> {
    return this.runner<T>(text, params);
  }

  async one<T = Record<string, unknown>>(text: string, params: QueryParams = []): Promise<T | undefined> {
    return (await this.query<T>(text, params))[0];
  }

  transaction<T>(callback: (database: SpokenDatabase) => Promise<T>): Promise<T> {
    return this.transactionRunner(callback);
  }

  close(): Promise<void> {
    return this.closeRunner();
  }
}

export async function initializeDatabase(options: DatabaseOptions = {}): Promise<SpokenDatabase> {
  return SpokenDatabase.open(options);
}

export async function runMigrations(database: SpokenDatabase): Promise<void> {
  const directory = new URL('../migrations/', import.meta.url);
  const files = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  await database.transaction(async (transaction) => {
    if (transaction.driver === 'postgres') await transaction.query('select pg_advisory_xact_lock(742391084)');
    await transaction.query(`create table if not exists schema_migrations (
      version text primary key, applied_at timestamptz not null default now()
    )`);
    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      const applied = await transaction.one('select version from schema_migrations where version = $1', [version]);
      if (applied) continue;
      const sql = await readFile(new URL(file, directory), 'utf8');
      const statements = sql.split(/;\s*(?:\r?\n|$)/).map((part) => part.trim()).filter((part) => part.replace(/--.*$/gm, '').trim().length > 0);
      for (const statement of statements) await transaction.query(statement);
      await transaction.query('insert into schema_migrations(version) values ($1)', [version]);
    }
  });
}
