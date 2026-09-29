import { Module } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import { AppService } from '../app.service';
import { AlertEntity } from '../models/alert.model';
import { AlertIncidentEntity } from '../models/alert-incident.model';
import { DOMAIN_BASE_IMPORTS } from '../modules/shared-domain-imports';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  providers: [
    {
      provide: AppService,
      useFactory: (
        alertModel: Model<AlertEntity>,
        incidentModel: Model<AlertIncidentEntity>,
      ) =>
        // Backfill only calls model-backed incident methods. Skip AppService's
        // Redis/topology clients and the full module's unrelated background workers.
        Object.assign(Object.create(AppService.prototype), {
          alertModel,
          incidentModel,
        }) as AppService,
      inject: [
        getModelToken(AlertEntity.name),
        getModelToken(AlertIncidentEntity.name),
      ],
    },
  ],
})
export class AlertIncidentBackfillModule {}
