import { Module } from '@nestjs/common';
import { PartsController } from './parts.controller';
import { PartsService } from './parts.service';
import { PartMakesNormalizer } from './part-makes.normalizer';
import { PrismaModule } from '../prisma/prisma.module';

import { LocationsModule } from '../locations/locations.module';

@Module({
  imports: [LocationsModule, PrismaModule],
  controllers: [PartsController],
  providers: [PartsService, PartMakesNormalizer],
  exports: [PartsService],
})
export class PartsModule {}
