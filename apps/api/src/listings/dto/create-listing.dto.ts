import { IsString, IsInt, IsNumber, IsOptional, IsEnum, IsBoolean, IsArray, IsIn, Min, MinLength, MaxLength, IsPositive, ArrayMaxSize, IsNotEmpty, IsLatitude, IsLongitude, Max } from 'class-validator';
import { FuelType, Transmission, ItemCondition, ListingType } from '@prisma/client';
import { BODY_TYPES, CANCELLATION_POLICIES, DEAL_TYPE_BY_SECTION, DRIVE_TYPES, MAX_IMAGES_BY_SECTION, MIN_LISTING_YEAR_BY_SECTION, minListingYearMessage } from '../../common/options';
import { IsListingYear } from '../../common/validation/listing-year';
import { IsTrustedImageUrl } from '../../common/validators/trusted-image-url.validator';
import { MAX_INT, MaxEntryLength } from '../../common/validation/column-limits';
import { MAX_PRICE } from '../../common/validation/column-rules';
import { IsOperationId } from '../../common/save-operation/operation-id.decorator';

export class CreateListingDto {
  @IsOperationId()
  operationId?: string;

  @IsString({ message: 'العنوان يجب أن يكون نصاً' })
  @MaxLength(200, { message: 'العنوان يجب ألا يتجاوز 200 حرف' })
  @MinLength(5, { message: 'العنوان يجب أن يكون 5 أحرف على الأقل' })
  title!: string;

  @IsString({ message: 'الوصف يجب أن يكون نصاً' })
  @MaxLength(2000, { message: 'الوصف يجب ألا يتجاوز 2000 حرف' })
  @MinLength(10, { message: 'الوصف يجب أن يكون 10 أحرف على الأقل' })
  description!: string;

  @IsInt({ message: 'سنة الصنع يجب أن تكون رقماً صحيحاً' })
  @Min(MIN_LISTING_YEAR_BY_SECTION.cars, { message: minListingYearMessage('cars') })
  @IsListingYear()
  year!: number;

  @IsOptional()
  @IsNumber({}, { message: 'السعر يجب أن يكون رقماً' })
  @Min(0, { message: 'السعر لا يمكن أن يكون سالباً' })
  @Max(MAX_PRICE)
  price?: number;

  @IsOptional()
  @IsInt({ message: 'الممشى يجب أن يكون رقماً صحيحاً' })
  @Min(0, { message: 'الممشى لا يمكن أن يكون سالباً' })
  @Max(MAX_INT)
  mileage?: number;

  @IsOptional()
  @IsEnum(FuelType, { message: 'نوع الوقود غير صالح' })
  fuelType?: FuelType;

  @IsOptional()
  @IsEnum(Transmission, { message: 'نوع ناقل الحركة غير صالح' })
  transmission?: Transmission;

  @IsOptional()
  @IsIn(BODY_TYPES, { message: 'نوع الهيكل غير صالح' })
  bodyType?: string;

  @IsOptional()
  @IsString({ message: 'اللون الخارجي يجب أن يكون نصاً' })
  exteriorColor?: string;

  @IsOptional()
  @IsString({ message: 'اللون الداخلي يجب أن يكون نصاً' })
  interior?: string;

  @IsOptional()
  @IsString({ message: 'سعة المحرك يجب أن تكون نصاً' })
  engineSize?: string;

  @IsOptional()
  @IsInt({ message: 'القوة الحصانية يجب أن تكون رقماً صحيحاً' })
  @Min(0)
  @Max(MAX_INT)
  horsepower?: number;

  @IsOptional()
  @IsInt({ message: 'عدد الأبواب يجب أن يكون رقماً صحيحاً' })
  @Min(0)
  @Max(MAX_INT)
  doors?: number;

  @IsOptional()
  @IsInt({ message: 'عدد المقاعد يجب أن يكون رقماً صحيحاً' })
  @Min(0)
  @Max(MAX_INT)
  seats?: number;

  @IsOptional()
  @IsIn(DRIVE_TYPES, { message: 'نظام الدفع غير صالح' })
  driveType?: string;

  @IsOptional()
  @IsArray({ message: 'المميزات يجب أن تكون قائمة' })
  @IsString({ each: true, message: 'كل ميزة يجب أن تكون نصاً' })
  @MaxEntryLength('المميزات')
  features?: string[];

  @IsOptional()
  @IsString({ message: 'العملة يجب أن تكون نصاً' })
  currency?: string;

  @IsOptional()
  @IsBoolean({ message: 'قابلية التفاوض يجب أن تكون قيمة منطقية' })
  isPriceNegotiable?: boolean;

  @IsOptional()
  @IsEnum(ItemCondition, { message: 'حالة السيارة غير صالحة' })
  condition?: ItemCondition;

  @IsIn(DEAL_TYPE_BY_SECTION.cars, { message: 'نوع الإعلان غير صالح' })
  dealType!: ListingType;

  // سعر الإيجار الاسترشادي
  @IsOptional()
  @IsNumber({}, { message: 'سعر الإيجار اليومي يجب أن يكون رقماً' })
  @Min(0, { message: 'سعر الإيجار اليومي لا يمكن أن يكون سالباً' })
  @Max(MAX_PRICE)
  dailyPrice?: number;

  @IsOptional()
  @IsNumber({}, { message: 'سعر الإيجار الشهري يجب أن يكون رقماً' })
  @Min(0, { message: 'سعر الإيجار الشهري لا يمكن أن يكون سالباً' })
  @Max(MAX_PRICE)
  monthlyPrice?: number;

  @IsOptional()
  @IsBoolean({ message: 'خيار السائق يجب أن يكون قيمة منطقية' })
  withDriver?: boolean;

  @IsOptional()
  @IsNumber({}, { message: 'مبلغ التأمين يجب أن يكون رقماً' })
  @Min(0, { message: 'مبلغ التأمين لا يمكن أن يكون سالباً' })
  @Max(MAX_PRICE)
  depositAmount?: number;

  @IsOptional()
  @IsInt({ message: 'أدنى مدة للإيجار يجب أن تكون رقماً صحيحاً' })
  @Min(1, { message: 'أدنى مدة للإيجار يجب أن تكون يوماً واحداً على الأقل' })
  @Max(MAX_INT)
  minRentalDays?: number;

  @IsOptional()
  @IsInt({ message: 'حد الكيلومترات اليومي يجب أن يكون رقماً صحيحاً' })
  @Min(0, { message: 'حد الكيلومترات اليومي لا يمكن أن يكون سالباً' })
  @Max(MAX_INT)
  kmLimitPerDay?: number;

  @IsOptional()
  @IsIn(CANCELLATION_POLICIES, { message: 'سياسة الإلغاء غير صالحة' })
  cancellationPolicy?: string;

  @IsOptional()
  @IsBoolean({ message: 'خيار التوصيل يجب أن يكون قيمة منطقية' })
  deliveryAvailable?: boolean;

  @IsOptional()
  @IsBoolean({ message: 'خيار التأمين يجب أن يكون قيمة منطقية' })
  insuranceIncluded?: boolean;

  @IsOptional()
  @IsBoolean({ message: 'تفعيل الواتساب يجب أن يكون قيمة منطقية' })
  whatsappEnabled?: boolean;

  /** @deprecated accepted from legacy clients, silently discarded — do not persist */
  @IsOptional()
  @IsString()
  contactPhone?: string;

  /** @deprecated accepted from legacy clients, silently discarded — do not persist */
  @IsOptional()
  @IsString()
  whatsapp?: string;

  @IsInt({ message: 'معرف المحافظة يجب أن يكون رقماً صحيحاً' })
  @IsPositive({ message: 'معرف المحافظة يجب أن يكون رقماً موجباً' })
  @Max(MAX_INT)
  governorateId!: number;

  @IsInt({ message: 'معرف الولاية يجب أن يكون رقماً صحيحاً' })
  @IsPositive({ message: 'معرف الولاية يجب أن يكون رقماً موجباً' })
  @Max(MAX_INT)
  wilayaId!: number;

  @IsOptional()
  @IsLatitude({ message: 'خط العرض غير صالح' })
  latitude?: number;

  @IsOptional()
  @IsLongitude({ message: 'خط الطول غير صالح' })
  longitude?: number;

  @IsString({ message: 'معرف الماركة يجب أن يكون نصاً' })
  @IsNotEmpty({ message: 'معرف الماركة مطلوب' })
  brandId!: string;

  @IsString({ message: 'معرف الموديل يجب أن يكون نصاً' })
  @IsNotEmpty({ message: 'معرف الموديل مطلوب' })
  carModelId!: string;

  @IsOptional()
  @IsString({ message: 'معرف الفئة يجب أن يكون نصاً' })
  carTrimId?: string;

  @IsOptional()
  @IsArray({ message: 'الصور يجب أن تكون قائمة' })
  @IsString({ each: true, message: 'رابط الصورة يجب أن يكون نصاً' })
  @ArrayMaxSize(MAX_IMAGES_BY_SECTION.cars, { message: `لا يمكن تجاوز ${MAX_IMAGES_BY_SECTION.cars} صورة` })
  @IsTrustedImageUrl({ each: true })
  images?: string[];
}
