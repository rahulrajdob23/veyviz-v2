import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from './config/mongo.module';
import { LegalCommandController } from './legal-command.controller';
import { LegalHealthController } from './health/legal-health.controller';
import { LegalService } from './legal.service';
import { LegalAcceptanceEntity, LegalAcceptanceSchema } from './models/legal-acceptance.model';
import { LegalDocumentEntity, LegalDocumentSchema } from './models/legal-document.model';

@Module({
  imports: [
    MongoModule,
    MongooseModule.forFeature([
      { name: LegalDocumentEntity.name, schema: LegalDocumentSchema },
      { name: LegalAcceptanceEntity.name, schema: LegalAcceptanceSchema },
    ]),
  ],
  controllers: [LegalHealthController, LegalCommandController],
  providers: [LegalService],
})
export class LegalModule {}
