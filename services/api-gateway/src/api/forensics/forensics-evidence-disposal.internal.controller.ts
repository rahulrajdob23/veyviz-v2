import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ForensicsNativeDisposeRequestSchema, PhotoSubjectPurgeDisposeRequestSchema } from '@veyviz/contracts';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { ForensicsEvidenceDisposalService } from './forensics-evidence-disposal.service';

@Controller('/api/internal/forensics')
export class ForensicsEvidenceDisposalInternalController {
  constructor(private readonly disposal: ForensicsEvidenceDisposalService) {}

  @Post('evidence-disposal')
  @UseGuards(InternalServiceGuard)
  dispose(@Body(new ZodValidationPipe(ForensicsNativeDisposeRequestSchema)) body: unknown) {
    return this.disposal.dispose(body);
  }
  @Post('photo-disposal')
  @UseGuards(InternalServiceGuard)
  disposePhoto(@Body(new ZodValidationPipe(PhotoSubjectPurgeDisposeRequestSchema)) body: unknown) {
    return this.disposal.disposePhoto(body);
  }
}
