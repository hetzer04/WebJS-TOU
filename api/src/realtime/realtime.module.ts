import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { STUDY_MODELS } from '../study/study.schemas';
import { RealtimeGateway } from './realtime.gateway';

@Global()
@Module({
  imports: [MongooseModule.forFeature(STUDY_MODELS)],
  providers: [RealtimeGateway],
  exports: [RealtimeGateway],
})
export class RealtimeModule {}
