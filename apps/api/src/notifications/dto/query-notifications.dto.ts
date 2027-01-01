import { NotificationType } from '@prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { QueryChoices, QueryText } from '../../common/dto/query-params';

export class QueryNotificationsDto extends PaginationQueryDto {
  /** `unread` narrows the list; any other value means all. */
  @QueryText()
  filter?: string;

  /** One or several types: `type=MESSAGE` or `type=MESSAGE,SYSTEM`. */
  @QueryChoices(Object.values(NotificationType), 'نوع الإشعار غير صالح')
  type?: NotificationType[];
}
