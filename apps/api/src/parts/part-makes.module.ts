import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PartMakesNormalizer } from './part-makes.normalizer';

@Module({
  imports: [PrismaModule],
  providers: [PartMakesNormalizer],
  exports: [PartMakesNormalizer],
})
export class PartMakesModule {}
