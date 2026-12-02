import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ModerationModule } from './moderation.module';
import { ContentFilterService } from './content-filter.service';
import { TermsAcceptedGuard } from './terms-accepted.guard';

@Global()
@Module({
  imports: [PrismaModule, ModerationModule],
  providers: [ContentFilterService, TermsAcceptedGuard],
  exports: [ContentFilterService, TermsAcceptedGuard],
})
export class ContentSafetyModule {}
