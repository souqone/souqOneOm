import {
  IsString, IsOptional, IsEnum, IsInt, IsBoolean,
  IsNumber, IsArray, Min, MinLength, MaxLength, IsPositive, ArrayMinSize
} from 'class-validator';
import { EquipmentType, OperatorType } from '@prisma/client';
import { IsTrustedImageUrl } from '../../common/validators/trusted-image-url.validator';

export class UpdateOperatorListingDto {
  @IsOptional()
  @IsString() 
  @MinLength(5)
  @MaxLength(100)
  title?: string;

  @IsOptional()
  @IsString() 
  @MinLength(10)
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsEnum(OperatorType, { message: 'نوع الخدمة غير صالح' })
  operatorType?: OperatorType;

  @IsOptional() @IsArray() @IsString({ each: true })
  specializations?: string[];

  @IsOptional()
  @IsInt() @Min(0)
  experienceYears?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsEnum(EquipmentType, { each: true, message: 'نوع المعدة غير صالح' })
  equipmentTypes?: EquipmentType[];

  @IsOptional()
  @IsArray() 
  @ArrayMinSize(1) 
  @IsString({ each: true })
  certifications?: string[];

  @IsOptional()
  @IsNumber() @Min(1)
  dailyRate?: number;

  @IsOptional()
  @IsNumber() @Min(1)
  hourlyRate?: number;

  @IsOptional() @IsString()
  currency?: string;

  @IsOptional() @IsBoolean()
  isPriceNegotiable?: boolean;

  @IsOptional()
  @IsInt()
  @IsPositive()
  governorateId?: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  wilayaId?: number;

  @IsOptional() @IsNumber()
  latitude?: number;

  @IsOptional() @IsNumber()
  longitude?: number;

  @IsOptional()
  @IsString()
  @IsTrustedImageUrl()
  profileImageUrl?: string;

  /** @deprecated Read from user profile phone instead */
  @IsOptional()
  @IsString() @MinLength(8)
  contactPhone?: string;

  /** @deprecated Managed via whatsappEnabled flag */
  @IsOptional()
  @IsString() @MinLength(8)
  whatsapp?: string;

  @IsOptional()
  @IsBoolean()
  whatsappEnabled?: boolean;
}
