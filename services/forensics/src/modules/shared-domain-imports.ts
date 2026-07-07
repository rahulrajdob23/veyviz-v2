import { ConfigModule } from '@nestjs/config';

export const DOMAIN_BASE_IMPORTS: Array<ReturnType<typeof ConfigModule.forRoot>> = [
  ConfigModule.forRoot({ isGlobal: true }),
];
