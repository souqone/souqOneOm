import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class GeoService {
  constructor(private prisma: PrismaService) {}

  /**
   * Validates that the provided wilaya actually belongs to the provided governorate.
   * Throws BadRequestException if they don't match or if required and missing.
   */
  async validateLocationPair(governorateId?: number, wilayaId?: number, required = true): Promise<void> {
    if (!governorateId || !wilayaId) {
      if (required) {
        throw new BadRequestException('المحافظة والولاية مطلوبتان');
      }
      if (governorateId || wilayaId) {
        throw new BadRequestException('يجب توفير كل من المحافظة والولاية معاً');
      }
      return;
    }

    const wilaya = await this.prisma.wilaya.findUnique({
      where: { id: wilayaId },
      select: { governorateId: true },
    });

    if (!wilaya || wilaya.governorateId !== governorateId) {
      throw new BadRequestException('الولاية لا تتبع للمحافظة المحددة');
    }
  }
}
