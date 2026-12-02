import { initializeDatabase } from './context.js';
import { seedDatabase } from './seed.js';

const command = process.argv[2] ?? 'migrate';
const database = await initializeDatabase({ seed: false });
try {
  if (command === 'seed') await seedDatabase(database);
  else if (command !== 'migrate') throw new Error(`Unknown database command: ${command}`);
  console.log(`Database ${command} completed using ${database.driver}`);
} finally {
  await database.close();
}
