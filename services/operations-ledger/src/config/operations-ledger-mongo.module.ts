import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { readFileSync } from 'node:fs';
import { OPERATIONS_LEDGER_PRIVATE_DB_TARGET } from '../contracts/operations-ledger-command-contracts';

const DEFAULT_OPERATIONS_LEDGER_MONGO_URI = 'mongodb://mongo:27017/veyviz_operations_ledger';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: () => ({
        uri: readFirstSecretEnv(
          [
            process.env.OPERATIONS_LEDGER_MONGO_URI_FILE,
            process.env.OPERATIONS_LEDGER_DB_URL_FILE,
            process.env.MONGO_URI_FILE,
          ],
          [
            process.env.OPERATIONS_LEDGER_MONGO_URI,
            process.env.OPERATIONS_LEDGER_DB_URL,
            process.env.MONGO_URI,
          ],
        ),
        dbName:
          process.env.OPERATIONS_LEDGER_MONGO_DB?.trim() ||
          process.env.OPERATIONS_LEDGER_DB_NAME?.trim() ||
          OPERATIONS_LEDGER_PRIVATE_DB_TARGET,
      }),
    }),
  ],
  exports: [MongooseModule],
})
export class OperationsLedgerMongoModule {}

function readFirstSecretEnv(
  fileCandidates: Array<string | undefined>,
  valueCandidates: Array<string | undefined>,
) {
  for (const filePath of fileCandidates) {
    const normalized = filePath?.trim();
    if (!normalized) continue;
    const value = readFileSync(normalized, 'utf8').trim();
    if (value) return value;
  }
  for (const value of valueCandidates) {
    const normalized = value?.trim();
    if (normalized) return normalized;
  }
  return DEFAULT_OPERATIONS_LEDGER_MONGO_URI;
}
