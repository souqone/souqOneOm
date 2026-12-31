import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateBusListingDto } from '../../buses/dto/create-bus-listing.dto';
import { CreateEquipmentListingDto } from '../../equipment/dto/create-equipment-listing.dto';
import { CreateOperatorListingDto } from '../../equipment/dto/create-operator-listing.dto';
import { UpdateOperatorListingDto } from '../../equipment/dto/update-operator-listing.dto';
import { CreateListingDto } from '../../listings/dto/create-listing.dto';
import { CreatePartDto } from '../../parts/dto/create-part.dto';
import { CreateServiceDto } from '../../services/dto/create-service.dto';
import { UpdateServiceDto } from '../../services/dto/update-service.dto';
import { resolveFieldErrorCode } from '../pipes/validation-field-errors';
import { isTrustedImageUrl, UNTRUSTED_IMAGE_URL_MESSAGE, validateTrustedImageUrl } from '../utils/image-url.validator';

const CLOUD = 'souqone-test-cloud';
const OWN = `https://res.cloudinary.com/${CLOUD}/image/upload/v1/listings/a.jpg`;
const OTHER_CLOUD = 'https://res.cloudinary.com/someone-else/image/upload/v1/a.jpg';
const FOREIGN = 'https://example.com/car.jpg';

describe('trusted image URLs (one rule for every image the API stores)', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env = { ...env, CLOUDINARY_CLOUD_NAME: CLOUD, NODE_ENV: 'test' };
  });
  afterAll(() => {
    process.env = env;
  });

  describe('isTrustedImageUrl', () => {
    it.each([
      ['our Cloudinary upload', OWN, true],
      ['a local upload path', '/uploads/123-a.jpg', true],
      ['localhost outside production', 'http://localhost:3000/a.jpg', true],
      ['another site', FOREIGN, false],
      ['another Cloudinary account', OTHER_CLOUD, false],
      ['plain http Cloudinary', `http://res.cloudinary.com/${CLOUD}/a.jpg`, false],
      ['a path that climbs out of uploads', '/uploads/../secret', false],
      ['an empty string', '  ', false],
      ['not a string', 42, false],
    ])('%s -> %s', (_name, url, expected) => {
      expect(isTrustedImageUrl(url)).toBe(expected);
    });

    it('refuses localhost in production', () => {
      process.env.NODE_ENV = 'production';
      expect(isTrustedImageUrl('http://localhost:3000/a.jpg')).toBe(false);
      expect(isTrustedImageUrl(OWN)).toBe(true);
    });

    it('refuses every URL in production when the cloud name is missing', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.CLOUDINARY_CLOUD_NAME;
      expect(isTrustedImageUrl(OWN)).toBe(false);
    });

    it('validateTrustedImageUrl throws the same rule as a 400', () => {
      expect(() => validateTrustedImageUrl(OWN)).not.toThrow();
      expect(() => validateTrustedImageUrl(FOREIGN)).toThrow(new BadRequestException(UNTRUSTED_IMAGE_URL_MESSAGE));
    });
  });

  type DtoClass = new () => object;
  const arrayCases: Array<[string, DtoClass]> = [
    ['cars create', CreateListingDto],
    ['buses create', CreateBusListingDto],
    ['equipment create', CreateEquipmentListingDto],
    ['parts create', CreatePartDto],
    ['services create', CreateServiceDto],
    ['services update', UpdateServiceDto],
  ];

  async function imagesError(dto: DtoClass, field: string, value: unknown) {
    const errors = await validate(plainToInstance(dto, { [field]: value }));
    return errors.find((e) => e.property === field);
  }

  it.each(arrayCases)('%s refuses an image from another site with INVALID_FORMAT', async (_name, dto) => {
    const error = await imagesError(dto, 'images', [OWN, FOREIGN]);
    expect(error?.constraints).toEqual(expect.objectContaining({ isTrustedImageUrl: UNTRUSTED_IMAGE_URL_MESSAGE }));
    expect(resolveFieldErrorCode(error!)).toBe('INVALID_FORMAT');
  });

  it.each(arrayCases)('%s accepts our own uploads', async (_name, dto) => {
    const error = await imagesError(dto, 'images', [OWN, '/uploads/1-a.jpg']);
    expect(error?.constraints?.isTrustedImageUrl).toBeUndefined();
  });

  const operatorCases: Array<[string, DtoClass]> = [
    ['operator create', CreateOperatorListingDto],
    ['operator update', UpdateOperatorListingDto],
  ];

  it.each(operatorCases)('%s checks profileImageUrl with the same rule', async (_name, dto) => {
    const bad = await imagesError(dto, 'profileImageUrl', FOREIGN);
    expect(bad?.constraints).toEqual(expect.objectContaining({ isTrustedImageUrl: UNTRUSTED_IMAGE_URL_MESSAGE }));
    const good = await imagesError(dto, 'profileImageUrl', OWN);
    expect(good?.constraints?.isTrustedImageUrl).toBeUndefined();
    const cleared = await imagesError(dto, 'profileImageUrl', null);
    expect(cleared).toBeUndefined();
  });

  describe('operator licences, typed or pictured', () => {
    const dtos: [string, new () => object][] = [
      ['CreateOperatorListingDto', CreateOperatorListingDto],
      ['UpdateOperatorListingDto', UpdateOperatorListingDto],
    ];

    it.each(dtos)(
      '%s takes typed licences and our uploads, and no other address',
      async (_name, Dto) => {
        const refused = async (certifications: string[]) => {
          const [error] = await validate(plainToInstance(Dto, { certifications }), { skipMissingProperties: true });
          return error?.constraints?.isWordsOrOwnUpload;
        };

        expect(await refused(['رخصة قيادة ثقيلة', OWN, '/uploads/123-a.jpg'])).toBeUndefined();
        for (const address of [FOREIGN, OTHER_CLOUD, '//example.com/a.jpg', ' HTTPS://example.com/a.jpg', 'file:///a.jpg']) {
          expect(await refused(['رخصة قيادة ثقيلة', address])).toBe(UNTRUSTED_IMAGE_URL_MESSAGE);
        }
      },
    );
  });
});
