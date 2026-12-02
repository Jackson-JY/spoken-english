import { buildApp } from './app.js';

export * from './app.js';

const app = await buildApp();
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
try {
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error);
  await app.close();
  process.exit(1);
}

const shutdown = async () => {
  await app.close();
  process.exit(0);
};
process.once('SIGINT', () => { void shutdown(); });
process.once('SIGTERM', () => { void shutdown(); });
