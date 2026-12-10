import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BoundedCacheService } from '../common/cache.service';
import { CoursesController } from './courses.controller';
import { CoursesService } from './courses.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { STUDY_MODELS } from './study.schemas';
import { SubmissionsController } from './submissions.controller';
import { SubmissionsService } from './submissions.service';

@Module({
  imports: [MongooseModule.forFeature(STUDY_MODELS)],
  controllers: [CoursesController, SubmissionsController, ReportsController],
  providers: [
    BoundedCacheService,
    CoursesService,
    SubmissionsService,
    ReportsService,
  ],
  exports: [
    BoundedCacheService,
    CoursesService,
    SubmissionsService,
    ReportsService,
    MongooseModule,
  ],
})
export class StudyModule {}
