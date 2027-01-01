import { Module } from '@nestjs/common';
import { OperatorLiveService } from './operator-live.service';

/** On its own so the home feed can use it without loading the operators module, which depends on search. */
@Module({
  providers: [OperatorLiveService],
  exports: [OperatorLiveService],
})
export class OperatorLiveModule {}
