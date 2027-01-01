import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import {
  THROTTLE_GUESTS_BY_DEVICE,
  ThrottleGuestsByDevice,
} from '../../decorators/throttle-guests-by-device.decorator';
import { BusesController } from '../../../buses/buses.controller';
import { EquipmentController } from '../../../equipment/equipment.controller';
import { ListingsController } from '../../../listings/listings.controller';
import { OperatorsController } from '../../../operators/operators.controller';
import { PartsController } from '../../../parts/parts.controller';
import { SearchController } from '../../../search/search.controller';
import { ServicesController } from '../../../services/services.controller';
import { CustomThrottlerGuard, GUEST_IP_LIMIT_FACTOR } from '../custom-throttler.guard';

@Controller('g9')
class G9Controller {
  @Get('device')
  @ThrottleGuestsByDevice()
  device() {
    return { ok: true };
  }

  @Get('plain')
  plain() {
    return { ok: true };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 3 }])],
  controllers: [G9Controller],
  providers: [{ provide: APP_GUARD, useClass: CustomThrottlerGuard }],
})
class G9Module {}

const deviceA = '0f8fad5b-d9cb-469f-a165-70867728950e';
const deviceB = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

function uuidV4(n: number): string {
  const hex = n.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
}

describe('Guest rate limit by device on the home routes (G9)', () => {
  let app: NestExpressApplication;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [G9Module] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', 1);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const hit = (path: string, ip: string, device?: string) => {
    const r = request(app.getHttpServer()).get(path).set('X-Forwarded-For', ip);
    return device ? r.set('X-Device-Id', device) : r;
  };

  it('gives each device on one IP its own limit', async () => {
    for (let i = 0; i < 3; i++) expect((await hit('/g9/device', '198.51.100.7', deviceA)).status).toBe(200);
    expect((await hit('/g9/device', '198.51.100.7', deviceA)).status).toBe(429);
    expect((await hit('/g9/device', '198.51.100.7', deviceB)).status).toBe(200);
  });

  it('still bounds one IP that keeps changing device ids', async () => {
    const wide = 3 * GUEST_IP_LIMIT_FACTOR;
    for (let i = 0; i < wide; i++) expect((await hit('/g9/device', '198.51.100.8', uuidV4(i + 1))).status).toBe(200);
    expect((await hit('/g9/device', '198.51.100.8', uuidV4(wide + 1))).status).toBe(429);
  });

  it('answers 400 VALIDATION_FAILED for a device id that is not a UUID v4', async () => {
    const res = await hit('/g9/device', '198.51.100.9', 'not-a-uuid');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('counts a guest with no device id by IP, as before', async () => {
    for (let i = 0; i < 3; i++) expect((await hit('/g9/device', '198.51.100.10')).status).toBe(200);
    expect((await hit('/g9/device', '198.51.100.10')).status).toBe(429);
  });

  it('leaves other routes counted by IP even with a device id', async () => {
    for (let i = 0; i < 3; i++) expect((await hit('/g9/plain', '198.51.100.11', uuidV4(100 + i))).status).toBe(200);
    expect((await hit('/g9/plain', '198.51.100.11', uuidV4(200))).status).toBe(429);
  });
});

describe('The browse lists, which many phones behind one mobile IP read', () => {
  it.each([
    ListingsController,
    BusesController,
    EquipmentController,
    OperatorsController,
    PartsController,
    ServicesController,
  ])('%p limits a guest by device', (controller) => {
    expect(Reflect.getMetadata(THROTTLE_GUESTS_BY_DEVICE, controller.prototype.findAll)).toBe(true);
  });
});

describe('The search, which the same phones type into', () => {
  it.each(['search', 'autocomplete'] as const)('limits a guest of %s by device', (route) => {
    expect(Reflect.getMetadata(THROTTLE_GUESTS_BY_DEVICE, SearchController.prototype[route])).toBe(true);
  });
});
