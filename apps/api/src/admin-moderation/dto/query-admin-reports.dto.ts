import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { ReportStatus, ReportTargetType } from '@prisma/client';

export class QueryAdminReportsDto {
  @IsOptional()
  @IsEnum(ReportStatus, { message: 'حالة البلاغ غير صالحة' })
  status?: ReportStatus;

  @IsOptional()
  @IsEnum(ReportTargetType, { message: 'نوع المحتوى المبلغ عنه غير صالح' })
  targetType?: ReportTargetType;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'رقم الصفحة يجب أن يكون عدداً صحيحاً' })
  @Min(1, { message: 'رقم الصفحة يجب أن يكون 1 على الأقل' })
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'حد النتائج يجب أن يكون عدداً صحيحاً' })
  @Min(1, { message: 'حد النتائج يجب أن يكون 1 على الأقل' })
  @Max(50, { message: 'الحد الأقصى للنتائج هو 50' })
  limit?: number = 20;
}
