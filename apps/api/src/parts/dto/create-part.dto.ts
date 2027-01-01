import { IsString, IsNumber, IsOptional, IsEnum, IsBoolean, IsArray, Min, MaxLength, MinLength, IsInt, IsPositive, IsIn, ArrayMaxSize, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { ListingType, PartCategory, PartCondition } from '@prisma/client';
import {
  COMPATIBLE_VEHICLE_TYPES,
  DEAL_TYPE_BY_SECTION,
  DEAL_TYPE_INVALID_MESSAGE,
  MAX_IMAGES_BY_SECTION,
  MIN_LISTING_YEAR_BY_SECTION,
  minListingYearMessage,
  PART_QUANTITIES,
  WARRANTY_DURATIONS,
} from '../../common/options';
import { IsListingYear } from '../../common/validation/listing-year';
import { IsTrustedImageUrl } from '../../common/validators/trusted-image-url.validator';
import { MAX_INT, MaxTextLength, TEXT_LIMITS, MaxEntryLength } from '../../common/validation/column-limits';
import { MAX_PRICE } from '../../common/validation/column-rules';
import { IsOperationId } from '../../common/save-operation/operation-id.decorator';

export class CreatePartDto {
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

  @IsEnum(PartCategory)
  partCategory!: PartCategory;

  @IsIn(DEAL_TYPE_BY_SECTION.parts, { message: DEAL_TYPE_INVALID_MESSAGE })
  dealType!: ListingType;

  @IsEnum(PartCondition, { message: 'حالة القطعة غير صالحة' })
  condition!: PartCondition;

  @IsOptional()
  @IsString()
  @MaxTextLength(TEXT_LIMITS.partNumber, 'رقم القطعة')
  partNumber?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxEntryLength('الماركات')
  compatibleMakes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxEntryLength('الموديلات')
  compatibleModels?: string[];

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  @Min(MIN_LISTING_YEAR_BY_SECTION.parts, { message: minListingYearMessage('parts') })
  @IsListingYear()
  yearFrom?: number;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  @Min(MIN_LISTING_YEAR_BY_SECTION.parts, { message: minListingYearMessage('parts') })
  @IsListingYear()
  yearTo?: number;

  @IsBoolean({ message: 'حقل أصلي/تجاري مطلوب' })
  isOriginal!: boolean;

  @IsNumber()
  @Type(() => Number)
  @IsPositive({ message: 'السعر يجب أن يكون أكبر من صفر' })
  @Max(MAX_PRICE)
  price!: number;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsBoolean()
  isPriceNegotiable?: boolean;

  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  governorateId!: number;

  @IsInt()
  @IsPositive()
  @Max(MAX_INT)
  wilayaId!: number;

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
  @IsArray({ message: 'الصور يجب أن تكون قائمة' })
  @ArrayMaxSize(MAX_IMAGES_BY_SECTION.parts, { message: `لا يمكن تجاوز ${MAX_IMAGES_BY_SECTION.parts} صور` })
  @IsString({ each: true, message: 'رابط الصورة يجب أن يكون نصاً' })
  @IsTrustedImageUrl({ each: true })
  images?: string[];

  @IsOptional()
  @IsBoolean()
  hasWarranty?: boolean;

  @IsOptional()
  @IsIn(WARRANTY_DURATIONS)
  warrantyDuration?: string;

  @IsOptional()
  @IsIn(PART_QUANTITIES)
  quantity?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @IsIn(COMPATIBLE_VEHICLE_TYPES, { each: true })
  compatibleVehicleTypes?: string[];
}
