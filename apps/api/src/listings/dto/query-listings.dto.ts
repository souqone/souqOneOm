import { IsOptional, IsString, IsEnum, IsIn, IsInt, IsNumber, Min, Max, MaxLength, IsPositive, IsArray } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { FuelType, Transmission, ItemCondition, ListingStatus, ListingType } from '@prisma/client';
import { QUERY_TEXT_MAX_LENGTH } from '../../common/dto/query-params';
import { MAX_INT } from '../../common/validation/column-limits';
import { BODY_TYPES, DEAL_TYPE_BY_SECTION, DRIVE_TYPES } from '../../common/options';

export class QueryListingsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'رقم الصفحة يجب أن يكون رقماً صحيحاً' })
  @Max(MAX_INT, { message: 'رقم الصفحة يجب أن يكون رقماً صحيحاً' })
  @Min(1, { message: 'رقم الصفحة يجب أن يكون 1 على الأقل' })
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'الحد يجب أن يكون رقماً صحيحاً' })
  @Min(1, { message: 'الحد يجب أن يكون 1 على الأقل' })
  @Max(50, { message: 'الحد يجب ألا يزيد عن 50' })
  limit?: number = 20;

  @IsOptional()
  @IsString({ message: 'نص البحث يجب أن يكون نصاً' })
  @MaxLength(QUERY_TEXT_MAX_LENGTH, { message: 'نص البحث طويل جداً' })
  search?: string;

  @IsOptional()
  @IsString({ message: 'الماركة يجب أن تكون نصاً' })
  @MaxLength(QUERY_TEXT_MAX_LENGTH, { message: 'اسم الماركة طويل جداً' })
  make?: string;

  @IsOptional()
  @IsString({ message: 'الموديل يجب أن يكون نصاً' })
  @MaxLength(QUERY_TEXT_MAX_LENGTH, { message: 'اسم الموديل طويل جداً' })
  model?: string;

  @IsOptional()
  @IsString({ message: 'الفئة يجب أن تكون نصاً' })
  @MaxLength(QUERY_TEXT_MAX_LENGTH, { message: 'اسم الفئة طويل جداً' })
  trim?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'أدنى سنة يجب أن تكون رقماً صحيحاً' })
  @Max(MAX_INT, { message: 'أدنى سنة يجب أن تكون رقماً صحيحاً' })
  yearMin?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'أقصى سنة يجب أن تكون رقماً صحيحاً' })
  @Max(MAX_INT, { message: 'أقصى سنة يجب أن تكون رقماً صحيحاً' })
  yearMax?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'أدنى سعر يجب أن يكون رقماً' })
  @Min(0, { message: 'أدنى سعر لا يمكن أن يكون سالباً' })
  priceMin?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'أقصى سعر يجب أن يكون رقماً' })
  @Min(0, { message: 'أقصى سعر لا يمكن أن يكون سالباً' })
  priceMax?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'أدنى ممشى يجب أن يكون رقماً صحيحاً' })
  @Max(MAX_INT, { message: 'أدنى ممشى يجب أن يكون رقماً صحيحاً' })
  @Min(0, { message: 'أدنى ممشى لا يمكن أن يكون سالباً' })
  mileageMin?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'أقصى ممشى يجب أن يكون رقماً صحيحاً' })
  @Max(MAX_INT, { message: 'أقصى ممشى يجب أن يكون رقماً صحيحاً' })
  @Min(0, { message: 'أقصى ممشى لا يمكن أن يكون سالباً' })
  mileageMax?: number;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
    if (typeof value === 'string') return value.split(',').map((v) => v.trim()).filter(Boolean);
    return value;
  })
  @IsArray({ message: 'نوع الوقود غير صالح' })
  @IsEnum(FuelType, { each: true, message: 'نوع الوقود غير صالح' })
  fuelType?: FuelType[];

  @IsOptional()
  @IsEnum(Transmission, { message: 'نوع ناقل الحركة غير صالح' })
  transmission?: Transmission;

  @IsOptional()
  @IsEnum(ItemCondition, { message: 'حالة السيارة غير صالحة' })
  condition?: ItemCondition;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
    if (typeof value === 'string') return value.split(',').map((v) => v.trim()).filter(Boolean);
    return value;
  })
  @IsArray()
  @IsEnum(ItemCondition, { each: true, message: 'حالة السيارة غير صالحة' })
  conditions?: ItemCondition[];

  @IsOptional()
  @IsIn(BODY_TYPES, { message: 'نوع الهيكل غير صالح' })
  bodyType?: string;

  @IsOptional()
  @IsIn(DRIVE_TYPES, { message: 'نظام الدفع غير صالح' })
  driveType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'معرف المحافظة يجب أن يكون رقماً صحيحاً' })
  @Max(MAX_INT, { message: 'معرف المحافظة يجب أن يكون رقماً صحيحاً' })
  @IsPositive({ message: 'معرف المحافظة يجب أن يكون رقماً موجباً' })
  governorateId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'معرف الولاية يجب أن يكون رقماً صحيحاً' })
  @Max(MAX_INT, { message: 'معرف الولاية يجب أن يكون رقماً صحيحاً' })
  @IsPositive({ message: 'معرف الولاية يجب أن يكون رقماً موجباً' })
  wilayaId?: number;

  @IsOptional()
  @IsEnum(ListingStatus, { message: 'حالة الإعلان غير صالحة' })
  status?: ListingStatus;

  @IsOptional()
  @IsIn(DEAL_TYPE_BY_SECTION.cars, { message: 'نوع الإعلان غير صالح' })
  dealType?: ListingType;

  @IsOptional()
  @IsIn(['createdAt', 'price', 'year', 'mileage', 'viewCount'], { message: 'حقل الترتيب غير صالح' })
  sortBy?: string = 'createdAt';

  @IsOptional()
  @IsIn(['asc', 'desc'], { message: 'اتجاه الترتيب يجب أن يكون تصاعدي أو تنازلي' })
  sortOrder?: string = 'desc';

  @IsOptional()
  @IsString({ message: 'معرف البائع يجب أن يكون نصاً' })
  @MaxLength(QUERY_TEXT_MAX_LENGTH, { message: 'معرف البائع طويل جداً' })
  sellerId?: string;
}
