import { ForensicsDbService } from './forensics-db.service';

async function main() {
  process.env.FORENSICS_RUN_MIGRATIONS = 'true';
  const db = new ForensicsDbService();
  await db.onModuleInit();
  await db.onModuleDestroy();
}

main().catch((error) => {
  // Surface a non-zero exit code for CI/operator migration runs.
  console.error(error);
  process.exitCode = 1;
});
