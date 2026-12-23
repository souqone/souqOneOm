import { BadRequestException } from '@nestjs/common';
import { readDeviceIdHeader } from './device-id';

describe('readDeviceIdHeader (G9)', () => {
  it('accepts a UUID v4 and ignores a missing header', () => {
    expect(readDeviceIdHeader(undefined)).toBeNull();
    expect(readDeviceIdHeader('0F8FAD5B-D9CB-469F-A165-70867728950E')).toBe('0f8fad5b-d9cb-469f-a165-70867728950e');
  });

  it.each(['abc', '6ba7b810-9dad-11d1-80b4-00c04fd430c8'])('rejects %s', (header) => {
    expect(() => readDeviceIdHeader(header)).toThrow(BadRequestException);
  });
});
