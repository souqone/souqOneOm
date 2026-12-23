import {
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';

export function maxListingYear(): number {
  return new Date().getFullYear() + 1;
}

export function IsListingYear(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isListingYear',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'number' || !Number.isInteger(value)) {
            return false;
          }
          return value <= maxListingYear();
        },
        defaultMessage(_args: ValidationArguments) {
          return `سنة الصنع لا يمكن أن تتجاوز ${maxListingYear()}`;
        },
      },
    });
  };
}
