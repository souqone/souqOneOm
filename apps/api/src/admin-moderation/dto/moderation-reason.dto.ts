import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

export class ModerationReasonDto {
  @IsString({ message: 'السبب يجب أن يكون نصاً' })
  @IsNotEmpty({ message: 'السبب مطلوب' })
  @MinLength(1, { message: 'السبب مطلوب' })
  @MaxLength(300, { message: 'السبب يجب ألا يتجاوز 300 حرف' })
  reason!: string;
}
