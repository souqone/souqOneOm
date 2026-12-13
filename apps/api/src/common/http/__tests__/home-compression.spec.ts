import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { homeCompression, isHomeRoute } from '../home-compression';

const BIG = { items: Array.from({ length: 50 }, (_, i) => ({ id: `item-${i}`, title: 'سيارة للبيع', price: 4500 })) };

@Controller('home/feed')
class FakeHomeController {
  @Get()
  feed() {
    return BIG;
  }

  @Get('config')
  config() {
    return { enabled: true };
  }
}

@Controller('listings')
class FakeListingsController {
  @Get()
  list() {
    return BIG;
  }
}

@Module({ controllers: [FakeHomeController, FakeListingsController] })
class FakeModule {}

describe('homeCompression', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [FakeModule] }).compile();
    app = mod.createNestApplication();
    app.use(homeCompression());
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('gzips a large home feed response when the client accepts gzip', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/home/feed?limit=20').set('Accept-Encoding', 'gzip');
    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(res.body).toEqual(BIG); // supertest unzips it
  });

  it('leaves the response plain when the client does not accept gzip', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/home/feed').set('Accept-Encoding', 'identity');
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.body).toEqual(BIG);
  });

  it('does not gzip a home response under the size threshold', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/home/feed/config').set('Accept-Encoding', 'gzip');
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.body).toEqual({ enabled: true });
  });

  it('does not touch other routes', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/listings').set('Accept-Encoding', 'gzip');
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.body).toEqual(BIG);
  });

  it('matches only the home prefix', () => {
    expect(isHomeRoute('/api/v1/home')).toBe(true);
    expect(isHomeRoute('/api/v1/home/feed/new-count?since=x')).toBe(true);
    expect(isHomeRoute('/api/v1/homes')).toBe(false);
    expect(isHomeRoute('/api/v1/events')).toBe(false);
    expect(isHomeRoute(undefined)).toBe(false);
  });
});
