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

/** An entry a reader would take for a web address: the app shows such a licence as a picture. */
const looksLikeAddress = (value: string) => /^\s*(https?:|\/)/i.test(value);

/**
 * For a list that holds typed words beside the addresses of uploaded pictures: each entry that is an
 * address must be one of our own uploads, so that no other site's link is shown as a picture.
 */
export function IsWordsOrOwnUpload() {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isWordsOrOwnUpload',
      target: object.constructor,
      propertyName,
      options: { each: true, message: UNTRUSTED_IMAGE_URL_MESSAGE },
      validator: {
        validate: (value: unknown) => typeof value !== 'string' || !looksLikeAddress(value) || isTrustedImageUrl(value),
      },
    });
  };
}
