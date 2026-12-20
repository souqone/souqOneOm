import { registerDecorator, ValidationOptions } from 'class-validator';
import { isTrustedImageUrl, UNTRUSTED_IMAGE_URL_MESSAGE } from '../utils/image-url.validator';

/**
 * Accepts only our own uploaded image URLs (isTrustedImageUrl), so a client
 * cannot store a link to another site as a listing photo. Use with
 * `{ each: true }` on an array of URLs. A missing value is left to
 * IsOptional / IsNotEmpty on the same property.
 */
export function IsTrustedImageUrl(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isTrustedImageUrl',
      target: object.constructor,
      propertyName,
      options: { message: UNTRUSTED_IMAGE_URL_MESSAGE, ...validationOptions },
      validator: {
        validate(value: unknown) {
          return isTrustedImageUrl(value);
        },
      },
    });
  };
}
