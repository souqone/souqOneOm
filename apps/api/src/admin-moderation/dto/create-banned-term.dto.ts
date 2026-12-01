import { IsEnum, IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { BannedTermSeverity } from '@prisma/client';

export class CreateBannedTermDto {
  @IsString({ message: 'الكلمة يجب أن تكون نصاً' })
  @IsNotEmpty({ message: 'الكلمة مطلوبة' })
  @MinLength(1, { message: 'الكلمة مطلوبة' })
  @MaxLength(100, { message: 'الكلمة يجب ألا تتجاوز 100 حرف' })
  term!: string;

  @IsEnum(BannedTermSeverity, { message: 'مستوى الحظر غير صالح' })
  severity!: BannedTermSeverity;
}
