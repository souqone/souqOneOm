import { IsString, IsNumber, IsOptional, IsEnum, IsBoolean, IsArray, Min, MaxLength, MinLength, IsInt, IsPositive, IsIn, ArrayMinSize, ArrayMaxSize, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';
import { ListingType, PartCategory, PartCondition } from '@prisma/client';
import {
  COMPATIBLE_VEHICLE_TYPES,
  DEAL_TYPE_BY_SECTION,
  DEAL_TYPE_INVALID_MESSAGE,
  MAX_IMAGES_BY_SECTION,
  PART_QUANTITIES,
  WARRANTY_DURATIONS,
} from '../../common/options';
import { IsListingYear } from '../../common/validation/listing-year';

export class CreatePartDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @IsString()
  @MinLength(10)
  description!: string;

  @IsEnum(PartCategory)
  partCategory!: PartCategory;

  @IsIn(DEAL_TYPE_BY_SECTION.parts, { message: DEAL_TYPE_INVALID_MESSAGE })
  dealType!: ListingType;

  @IsEnum(PartCondition, { message: 'حالة القطعة غير صالحة' })
  condition!: PartCondition;

  @IsOptional()
  @IsString()
  partNumber?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  compatibleMakes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  compatibleModels?: string[];

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  @Min(1900)
  @IsListingYear()
  yearFrom?: number;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  @Min(1900)
  @IsListingYear()
  yearTo?: number;

  @IsBoolean({ message: 'حقل أصلي/تجاري مطلوب' })
  isOriginal!: boolean;

  @IsNumber()
  @Type(() => Number)
  @IsPositive({ message: 'السعر يجب أن يكون أكبر من صفر' })
  price!: number;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsBoolean()
  isPriceNegotiable?: boolean;

  @IsInt()
  @IsPositive()
  governorateId!: number;

  @IsInt()
  @IsPositive()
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

  @ValidateIf((o: CreatePartDto) => o.dealType !== 'WANTED' || o.images !== undefined)
  @IsArray({ message: 'الصور يجب أن تكون قائمة' })
  @ValidateIf((o: CreatePartDto) => o.dealType !== 'WANTED')
  @ArrayMinSize(1, { message: 'يجب إضافة صورة واحدة على الأقل' })
  @ValidateIf((o: CreatePartDto) => o.dealType !== 'WANTED' || o.images !== undefined)
  @ArrayMaxSize(MAX_IMAGES_BY_SECTION.parts, { message: `لا يمكن تجاوز ${MAX_IMAGES_BY_SECTION.parts} صور` })
  @IsString({ each: true })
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
