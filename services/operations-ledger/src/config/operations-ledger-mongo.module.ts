import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveServiceMongoAuthority } from '@veyviz/shared/dist/config/service-mongo';
import { readFileSync } from 'node:fs';
import { OPERATIONS_LEDGER_PRIVATE_DB_TARGET } from '../contracts/operations-ledger-command-contracts';
import { OPERATIONS_LEDGER_MODEL_DEFINITIONS } from '../models';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: () =>
        resolveServiceMongoAuthority({
          serviceName: 'Operations Ledger',
          envPrefix: 'OPERATIONS_LEDGER',
          defaultDatabase: OPERATIONS_LEDGER_PRIVATE_DB_TARGET,
          env: process.env,
          readFile: (filePath) => readFileSync(filePath, 'utf8'),
        }),
    }),
    MongooseModule.forFeature([...OPERATIONS_LEDGER_MODEL_DEFINITIONS]),
  ],
  exports: [MongooseModule],
})
export class OperationsLedgerMongoModule {}
