import {Module} from '@nestjs/common';
import {AlertsCoreModule} from './modules/alerts-core.module';
import {VisitFollowUpModule} from './notification-decisions/visit-follow-up.module';
@Module({imports:[AlertsCoreModule,VisitFollowUpModule.register([AlertsCoreModule])]})
export class AppModule {}
