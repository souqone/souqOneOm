import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class AcceptTermsDto {
  @IsString({ message: 'نسخة الشروط يجب أن تكون نصاً' })
  @IsNotEmpty({ message: 'نسخة الشروط مطلوبة' })
  @MaxLength(32, { message: 'نسخة الشروط غير صالحة' })
  version!: string;
}
