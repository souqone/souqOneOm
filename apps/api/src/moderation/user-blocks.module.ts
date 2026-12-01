import { Global, Module } from '@nestjs/common';
import { UserBlocksService } from './user-blocks.service';

@Global()
@Module({
  providers: [UserBlocksService],
  exports: [UserBlocksService],
})
export class UserBlocksModule {}
