import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { resolveServiceMongoAuthority } from '@veyviz/shared';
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
