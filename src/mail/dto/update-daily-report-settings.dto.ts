import { IsArray, IsBoolean, IsObject, IsOptional, IsString } from 'class-validator';
import {
  DailyReportChannelsConfig,
  DailyReportSectionsConfig,
} from '../entities/daily-report-settings.entity';

export class UpdateDailyReportSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  cronSchedule?: string;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsObject()
  channels?: DailyReportChannelsConfig;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  recipientRoles?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  recipientEmails?: string[];

  @IsOptional()
  @IsObject()
  includeSections?: DailyReportSectionsConfig;
}
