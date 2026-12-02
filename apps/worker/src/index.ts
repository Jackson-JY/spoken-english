import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { initializeDatabase, loadLocalEnvironment } from '@spoken/db';
import { createProcessorFromEnv } from './processor.js';

export * from './processor.js';
export * from './media.js';

const isMain = process.argv[1] ? resolve(process.argv[1]) === fileURLToPath(import.meta.url) : false;
if (isMain) {
  loadLocalEnvironment();
  if (!process.env.DATABASE_URL) {
    console.log('Worker local inline mode: PGlite jobs are processed by the API; no standalone polling started.');
  } else {
    const database = await initializeDatabase();
    const processor = await createProcessorFromEnv(database);
    const stopPolling = processor.startPolling();
    console.log(`Worker ${processor.workerId} polling PostgreSQL jobs`);
    const shutdown = async () => {
      stopPolling();
      await database.close();
      process.exit(0);
    };
    process.once('SIGINT', () => { void shutdown(); });
    process.once('SIGTERM', () => { void shutdown(); });
  }
}
