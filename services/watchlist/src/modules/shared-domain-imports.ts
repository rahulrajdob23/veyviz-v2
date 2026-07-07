import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from '../config/mongo.module';
import { WatchlistMatchEntity, WatchlistMatchSchema } from '../models/watchlist-match.model';
import { WatchlistPersonEntity, WatchlistPersonSchema } from '../models/watchlist-person.model';
import { WatchlistPolicyEntity, WatchlistPolicySchema } from '../models/watchlist-policy.model';
import {
  WatchlistSubscriberEntity,
  WatchlistSubscriberSchema,
} from '../models/watchlist-subscriber.model';
import {
  WatchlistSyncConfigEntity,
  WatchlistSyncConfigSchema,
} from '../models/watchlist-sync-config.model';

const MODEL_DEFINITIONS: Array<{ name: string; schema: unknown }> = [
  { name: WatchlistPersonEntity.name, schema: WatchlistPersonSchema },
  { name: WatchlistMatchEntity.name, schema: WatchlistMatchSchema },
  { name: WatchlistPolicyEntity.name, schema: WatchlistPolicySchema },
  { name: WatchlistSubscriberEntity.name, schema: WatchlistSubscriberSchema },
  { name: WatchlistSyncConfigEntity.name, schema: WatchlistSyncConfigSchema },
];

export const DOMAIN_BASE_IMPORTS = [
  ConfigModule.forRoot({ isGlobal: true }),
  ScheduleModule.forRoot(),
  MongoModule,
  MongooseModule.forFeature(MODEL_DEFINITIONS),
];
