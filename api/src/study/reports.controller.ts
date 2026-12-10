import {
  Controller,
  Get,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request, Response } from 'express';
import { JwtAuthGuard, RolesGuard } from '../auth/jwt-auth.guard';
import {
  AuthUser,
  CurrentUser,
  ParseObjectIdPipe,
} from '../common/decorators';
import { ReportsService } from './reports.service';
import { ExportCsvQueryDto, ReportPeriodQueryDto } from './study.dto';

@ApiTags('Reports & CSV Stream')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/v1')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('courses/:id/report')
  @ApiOperation({
    summary:
      'Отчет курса: сдаваемость/просрочки + сводка средних оценок через report-service (период до 90 дней)',
  })
  @ApiResponse({ status: 200, description: 'Сводный отчет курса' })
  @ApiResponse({ status: 400, description: 'Период превышает 90 дней или неверный формат даты' })
  @ApiResponse({ status: 503, description: 'Вспомогательный report-service временно недоступен' })
  getCourseReport(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) courseId: string,
    @Query() query: ReportPeriodQueryDto,
  ) {
    return this.reportsService.getCourseReport(user, courseId, query);
  }

  @Get('reports/export.csv')
  @ApiOperation({
    summary:
      'Потоковая выгрузка CSV через курсор MongoDB и pipeline (с экранированием формул)',
  })
  @ApiResponse({ status: 200, description: 'Поток text/csv' })
  async exportCsv(
    @CurrentUser() user: AuthUser,
    @Query() query: ExportCsvQueryDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.reportsService.streamCsvExport(user, query, req, res);
  }
}
