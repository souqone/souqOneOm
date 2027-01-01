import {
  IsInt,
  IsString,
  IsEnum,
  IsIn,
  IsOptional,
  IsNumber,
  IsArray,
  IsBoolean,
  Min,
  MinLength,
  MaxLength,
  Matches,
  IsPositive,
  ArrayMinSize,
  ArrayMaxSize,
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface, Max
} from 'class-validator';
import { Type } from 'class-transformer';
import { ServiceType, ProviderType } from '@prisma/client';
import { ALL_SERVICE_SPECIALIZATION_KEYS, MAX_IMAGES_BY_SECTION, WORKING_DAYS } from '../../common/options';
import { IsTrustedImageUrl } from '../../common/validators/trusted-image-url.validator';
import { MAX_INT, MaxTextLength, TEXT_LIMITS } from '../../common/validation/column-limits';
import { MAX_PRICE } from '../../common/validation/column-rules';
import { SERVICE_PRICE_RANGE_MESSAGE } from '../../common/form-rules/service.rules';
import { IsOperationId } from '../../common/save-operation/operation-id.decorator';

@ValidatorConstraint({ name: 'isGreaterThanOrEqualTo', async: false })
class IsGreaterThanOrEqualToConstraint implements ValidatorConstraintInterface {
  validate(propertyValue: any, args: ValidationArguments) {
    const [relatedPropertyName] = args.constraints;
    const relatedValue = (args.object as any)[relatedPropertyName];
    if (propertyValue === undefined || propertyValue === null) {
      return true;
    }
    if (relatedValue === undefined || relatedValue === null) {
      return true;
    }
    return Number(propertyValue) >= Number(relatedValue);
  }

  defaultMessage(args: ValidationArguments) {
    const [relatedPropertyName] = args.constraints;
    return `${args.property} must be greater than or equal to ${relatedPropertyName}`;
  }
}

function IsGreaterThanOrEqualTo(property: string, validationOptions?: ValidationOptions) {
  return function (object: Object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName: propertyName,
      options: validationOptions,
      constraints: [property],
      validator: IsGreaterThanOrEqualToConstraint,
    });
  };
}

export class CreateServiceDto {
  @IsOperationId()
  operationId?: string;

  @IsString()
  @MaxLength(200, { message: 'العنوان يجب ألا يتجاوز 200 حرف' })
  @MinLength(3, { message: 'العنوان يجب أن يكون 3 أحرف على الأقل' })
  title!: string;

  @IsString()
  @MaxLength(2000, { message: 'الوصف يجب ألا يتجاوز 2000 حرف' })
  @MinLength(10, { message: 'الوصف يجب أن يكون 10 أحرف على الأقل' })
  description!: string;

  @IsEnum(ServiceType)
  serviceType!: ServiceType;

  @IsEnum(ProviderType)
  providerType!: ProviderType;

  @IsString()
  @MinLength(3, { message: 'اسم المزود يجب أن يكون 3 أحرف على الأقل' })
  @MaxLength(100)
  providerName!: string;

  @IsOptional()
  @IsArray()
  @IsIn(ALL_SERVICE_SPECIALIZATION_KEYS, { each: true, message: 'التخصص غير صالح' })
  specializations?: string[];

  @IsNumber({}, { message: 'السعر الأدنى يجب أن يكون رقمًا' })
  @Type(() => Number)
  @IsPositive({ message: 'السعر الأدنى يجب أن يكون أكبر من صفر' })
  @Max(MAX_PRICE)
  priceFrom!: number;

  @IsOptional()
  @IsNumber({}, { message: 'السعر الأعلى يجب أن يكون رقمًا' })
  @Type(() => Number)
  @Min(0, { message: 'السعر الأعلى يجب أن يكون 0 أو أكثر' })
  @IsGreaterThanOrEqualTo('priceFrom', { message: SERVICE_PRICE_RANGE_MESSAGE })
  /** null on an edit clears the top price. */
  @Max(MAX_PRICE)
  priceTo?: number | null;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsBoolean()
  isHomeService?: boolean;

  @IsOptional()
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'صيغة وقت الفتح يجب أن تكون HH:mm' })
  workingHoursOpen?: string;

  @IsOptional()
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'صيغة وقت الإغلاق يجب أن تكون HH:mm' })
  workingHoursClose?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @IsIn(WORKING_DAYS, { each: true, message: 'يوم العمل غير صالح' })
  workingDays?: string[];

  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  governorateId!: number;

  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  wilayaId!: number;

  @IsOptional()
  @IsString()
  @MaxTextLength(TEXT_LIMITS.address, 'العنوان التفصيلي')
  address?: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  latitude?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  longitude?: number;

  /** @deprecated Read from user profile phone instead */
  @IsOptional()
  @IsString()
  contactPhone?: string;

  /** @deprecated Managed via whatsappEnabled flag */
  @IsOptional()
  @IsString()
  whatsapp?: string;

  @IsOptional()
  @IsBoolean()
  whatsappEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxTextLength(TEXT_LIMITS.website, 'الرابط')
  website?: string;

  @IsArray({ message: 'الصور يجب أن تكون مصفوفة' })
  @ArrayMinSize(1, { message: 'يجب إضافة صورة واحدة على الأقل' })
  @ArrayMaxSize(MAX_IMAGES_BY_SECTION.services, { message: `لا يمكن تجاوز ${MAX_IMAGES_BY_SECTION.services} صور` })
  @IsString({ each: true, message: 'كل صورة يجب أن تكون رابط نصي صحيح' })
  @IsTrustedImageUrl({ each: true })
  images!: string[];
}
