import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { ReportResolutionAction } from '../admin-moderation.types';

export class ResolveReportDto {
  @IsEnum(ReportResolutionAction, { message: 'إجراء معالجة البلاغ غير صالح' })
  action!: ReportResolutionAction;

  @IsString({ message: 'الملاحظة يجب أن تكون نصاً' })
  @IsNotEmpty({ message: 'ملاحظة المعالجة مطلوبة' })
  @MinLength(1, { message: 'ملاحظة المعالجة مطلوبة' })
  @MaxLength(500, { message: 'ملاحظة المعالجة يجب ألا تتجاوز 500 حرف' })
  note!: string;

  @ValidateIf((o: ResolveReportDto) => o.action === ReportResolutionAction.SUSPEND_OWNER || o.suspendDays !== undefined)
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'مدة الإيقاف يجب أن تكون عدداً صحيحاً بالأيام' })
  @Min(1, { message: 'الحد الأدنى لمدة الإيقاف هو يوم واحد' })
  @Max(365, { message: 'الحد الأقصى لمدة الإيقاف هو 365 يوماً' })
  suspendDays?: number;
}
