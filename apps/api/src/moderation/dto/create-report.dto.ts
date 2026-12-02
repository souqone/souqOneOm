import {
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ReportReason, ReportTargetType } from '@prisma/client';

export const REPORTABLE_LISTING_MODELS = [
  'listing',
  'busListing',
  'equipmentListing',
  'operatorListing',
  'sparePart',
  'carService',
] as const;

export type ReportableListingModel = (typeof REPORTABLE_LISTING_MODELS)[number];

export class CreateReportDto {
  @IsEnum(ReportTargetType)
  targetType!: ReportTargetType;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  targetId!: string;

  @ValidateIf((o: CreateReportDto) => o.targetType === ReportTargetType.LISTING)
  @IsString()
  @IsIn(REPORTABLE_LISTING_MODELS)
  targetModel?: ReportableListingModel;

  @IsEnum(ReportReason)
  reason!: ReportReason;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  details?: string;
}
