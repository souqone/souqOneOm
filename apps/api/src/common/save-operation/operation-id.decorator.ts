import { applyDecorators } from '@nestjs/common';
import { IsOptional, IsUUID } from 'class-validator';

/** The id the client gives one draft, so that sending it twice creates one listing. */
export const IsOperationId = () => applyDecorators(IsOptional(), IsUUID());
