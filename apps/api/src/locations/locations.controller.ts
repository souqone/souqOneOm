import { Controller, Get, Header, Query, ParseIntPipe } from '@nestjs/common';
import { LocationsService } from './locations.service';
import { NearestWilayaQueryDto } from './dto/nearest-wilaya-query.dto';

@Controller('locations')
export class LocationsController {
  constructor(private readonly locationsService: LocationsService) {}

  @Get('governorates')
  async getGovernorates() {
    return this.locationsService.getGovernorates();
  }

  @Get('wilayas')
  async getWilayas(@Query('governorateId', ParseIntPipe) governorateId: number) {
    return this.locationsService.getWilayas(governorateId);
  }

  /** Home feed contract section 9 (D15): GPS point to the nearest wilaya. */
  @Get('nearest-wilaya')
  @Header('Cache-Control', 'private, no-store')
  async getNearestWilaya(@Query() query: NearestWilayaQueryDto) {
    return this.locationsService.nearestWilaya(query.lat, query.lng);
  }
}
