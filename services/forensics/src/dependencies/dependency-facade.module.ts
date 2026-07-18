import { Module } from '@nestjs/common';
import { ForensicsDependencyFacadeController } from './dependency-facade.controller';
import { ForensicsDependencyFacadeService } from './dependency-facade.service';

@Module({
  controllers: [ForensicsDependencyFacadeController],
  providers: [ForensicsDependencyFacadeService],
})
export class ForensicsDependencyFacadeModule {}
