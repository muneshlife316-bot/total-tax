import 'dotenv/config';
import { closeDatabasePool, verifyDatabaseConnection } from './db.ts';
import { runMigrationsAndSeed } from './migrations.ts';

async function main(): Promise<void> {
  await verifyDatabaseConnection();
  await runMigrationsAndSeed();
  console.log('Database migrations and seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Migration failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabasePool();
  });
