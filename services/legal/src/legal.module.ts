import { Module } from '@nestjs/common';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { MongoModule } from './config/mongo.module';
import { LegalCommandController } from './legal-command.controller';
import { LegalHealthController } from './health/legal-health.controller';
import { LegalService } from './legal.service';
import { LegalAcceptanceEntity, LegalAcceptanceSchema } from './models/legal-acceptance.model';
import { LegalDocumentEntity, LegalDocumentSchema } from './models/legal-document.model';
import { LEGAL_POLICY_ACTIVATION_ENABLED, LegalPolicyActivation } from './legal-policy-activation';

@Module({
  imports: [
    MongoModule,
    MongooseModule.forFeature([
      { name: LegalDocumentEntity.name, schema: LegalDocumentSchema },
      { name: LegalAcceptanceEntity.name, schema: LegalAcceptanceSchema },
    ]),
  ],
  controllers: [LegalHealthController, LegalCommandController],
  providers: [
    LegalService,
    {
      provide: LegalPolicyActivation,
      inject: [getModelToken(LegalDocumentEntity.name)],
      useFactory: (documents: Model<LegalDocumentEntity>) =>
        process.env[LEGAL_POLICY_ACTIVATION_ENABLED] === 'true' ? new LegalPolicyActivation(documents) : undefined,
    },
  ],
})
export class LegalModule {}
