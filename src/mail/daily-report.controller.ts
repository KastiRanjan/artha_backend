import { Body, Controller, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import JwtTwoFactorGuard from 'src/common/guard/jwt-two-factor.guard';
import { PermissionGuard } from 'src/common/guard/permission.guard';
import { GetUser } from 'src/common/decorators/get-user.decorator';
import { UserEntity } from 'src/auth/entity/user.entity';
import { DailyReportService } from './daily-report.service';
import { UpdateDailyReportSettingsDto } from './dto/update-daily-report-settings.dto';

@ApiTags('daily-report')
@Controller('daily-report')
@UseGuards(JwtTwoFactorGuard, PermissionGuard)
export class DailyReportController {
  constructor(private readonly dailyReportService: DailyReportService) {}

  @Get('settings')
  @ApiOperation({ summary: 'Get daily admin report settings' })
  getSettings() {
    return this.dailyReportService.getSettings();
  }

  @Put('settings')
  @ApiOperation({ summary: 'Update daily admin report settings' })
  updateSettings(
    @Body() dto: UpdateDailyReportSettingsDto,
    @GetUser() user: UserEntity,
  ) {
    return this.dailyReportService.updateSettings(dto, user);
  }

  @Get('preview')
  @ApiOperation({ summary: 'Preview daily admin summary report for a date' })
  preview(@Query('date') date?: string) {
    return this.dailyReportService.generateSummary(date);
  }

  @Post('send-now')
  @ApiOperation({ summary: 'Manually trigger the daily admin summary report' })
  sendNow(@Body('date') date?: string) {
    return this.dailyReportService.sendDailyReport('manual', date);
  }

  @Get('logs')
  @ApiOperation({ summary: 'Get daily admin report delivery logs' })
  getLogs(@Query('limit') limit?: string) {
    const parsed = limit ? parseInt(limit, 10) : 20;
    return this.dailyReportService.getLogs(Number.isNaN(parsed) ? 20 : parsed);
  }
}
