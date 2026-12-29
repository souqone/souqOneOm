import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { SimilarStatsQueryDto } from './dto/similar-stats-query.dto';
import { SimilarStatsService } from './similar-stats.service';

@Controller('admin/similar')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class SimilarStatsController {
  constructor(private readonly stats: SimilarStatsService) {}

  @Get('stats')
  read(@Query() { weeks }: SimilarStatsQueryDto) {
    return this.stats.read(weeks as number, new Date());
  }
}
