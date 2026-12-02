import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class GoogleAuthDto {
  @IsString({ message: 'رمز Google يجب أن يكون نصياً' })
  @IsNotEmpty({ message: 'رمز Google مطلوب' })
  credential!: string;

  @IsOptional()
  @IsString()
  nonce?: string;

  @IsOptional()
  @IsBoolean({ message: 'الموافقة على الشروط يجب أن تكون قيمة منطقية' })
  acceptTerms?: boolean;

  @IsOptional()
  @IsBoolean({ message: 'تأكيد العمر يجب أن يكون قيمة منطقية' })
  ageConfirmed?: boolean;
}
