import { Body, Controller, INestApplication, Logger, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsString, MinLength } from 'class-validator';
import request from 'supertest';
import { duplicateListingConflict } from '../errors/listing-conflicts';
import { createAppValidationPipe } from '../pipes/validation-field-errors';
import { LogFailedSaves } from './failed-save-log.interceptor';

class SaveDto {
  @IsString()
  @MinLength(5)
  title!: string;
}

@Controller('saves')
class SaveController {
  @LogFailedSaves('cars')
  @Post()
  save(@Body() dto: SaveDto) {
    if (dto.title === 'duplicate') throw duplicateListingConflict();
    if (dto.title === 'breaks here') throw new Error('database is away');
    return { title: dto.title };
  }
}

describe('LogFailedSaves', () => {
  let app: INestApplication;
  let warn: jest.SpyInstance;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [SaveController] }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(createAppValidationPipe([{ dto: SaveDto, allowedFields: new Set(['title']) }]));
    await app.init();
  });

  afterAll(() => app.close());

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => warn.mockRestore());

  const send = (title: string) =>
    request(app.getHttpServer())
      .post('/saves')
      .set('x-client-contract', '4')
      .set('x-railway-request-id', 'request-1')
      .set('user-agent', 'SouqOne/7')
      .send({ title });

  const logged = () => warn.mock.calls.map(([line]) => JSON.parse(line as string));

  it('says nothing about a save that works', async () => {
    await send('a good title').expect(201);

    expect(warn).not.toHaveBeenCalled();
  });

  it('names the fields the validation refused, without their values', async () => {
    await send('abc').expect(400);

    expect(logged()).toEqual([
      {
        section: 'cars',
        route: 'POST /saves',
        status: 400,
        code: null,
        fields: ['title'],
        requestId: 'request-1',
        clientContract: '4',
        userAgent: 'SouqOne/7',
      },
    ]);
    expect(warn.mock.calls[0][0]).not.toContain('abc');
  });

  it('records the code of a conflict', async () => {
    await send('duplicate').expect(409);

    expect(logged()).toEqual([expect.objectContaining({ status: 409, code: 'DUPLICATE_LISTING', fields: [] })]);
  });

  it('records an unexpected error as a 500', async () => {
    await send('breaks here').expect(500);

    expect(logged()).toEqual([expect.objectContaining({ status: 500, code: null })]);
  });
});
