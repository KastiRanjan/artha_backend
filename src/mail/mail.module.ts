import { Module } from '@nestjs/common';
import { MailerModule } from '@nestjs-modules/mailer';
import { TypeOrmModule } from '@nestjs/typeorm';
import * as dotenv from 'dotenv';
dotenv.config();
import { MailService } from 'src/mail/mail.service';
import { MailSettingsService } from 'src/mail/mail-settings.service';
import { MailSettingsController } from 'src/mail/mail-settings.controller';
import { MailSettings } from 'src/mail/entities/mail-settings.entity';
import { EmailTemplateAssignment } from 'src/mail/entities/email-template-assignment.entity';
import { DailyReportSettings } from 'src/mail/entities/daily-report-settings.entity';
import { DailyReportLog } from 'src/mail/entities/daily-report-log.entity';
import { EmailTemplateAssignmentService } from 'src/mail/email-template-assignment.service';
import { DailyReportService } from 'src/mail/daily-report.service';
import { DailyReportController } from 'src/mail/daily-report.controller';
import { EmailTemplateModule } from 'src/email-template/email-template.module';
import { EmailTemplateEntity } from 'src/email-template/entities/email-template.entity';
import { UserEntity } from 'src/auth/entity/user.entity';
import { Attendance } from 'src/attendence/entities/attendence.entity';
import { Leave } from 'src/leave/entities/leave.entity';
import { Task } from 'src/tasks/entities/task.entity';
import { Worklog } from 'src/worklog/entities/worklog.entity';
import { Holiday } from 'src/holiday/entities/holiday.entity';
import { Project } from 'src/projects/entities/project.entity';

const mailConfig = {
  host: process.env.MAIL_HOST || 'smtp.mailtrap.io',
  port: Number(process.env.MAIL_PORT || 2525),
  user: process.env.MAIL_USER || '',
  pass: process.env.MAIL_PASS || '',
  from: process.env.MAIL_FROM || 'artha',
  fromMail: process.env.MAIL_FROM || 'noreply@artha.com',
  preview: false,
  secure: false,
  ignoreTLS: true,
  queueName: 'artha-mail',
};

const isMailDryRun = (): boolean =>
  process.env.MAIL_DRY_RUN === 'true' ||
  process.env.MAIL_ENABLED === 'false' ||
  process.env.NODE_ENV === 'test';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MailSettings,
      EmailTemplateAssignment,
      DailyReportSettings,
      DailyReportLog,
      EmailTemplateEntity,
      UserEntity,
      Attendance,
      Leave,
      Task,
      Worklog,
      Holiday,
      Project,
    ]),
    EmailTemplateModule,
    MailerModule.forRootAsync({
      useFactory: () => {
        if (isMailDryRun()) {
          return {
            verifyTransporters: false,
            transport: {
              name: 'dry-run',
              version: '1.0.0',
              verify: () => Promise.resolve(true),
              send: (mail: any, callback: any) => {
                const messageId = `dry-run-${Date.now()}@artha.local`;
                callback(null, {
                  envelope: mail?.message?.getEnvelope?.(),
                  messageId,
                  accepted: [],
                  rejected: [],
                  pending: [],
                  response: 'MAIL_DRY_RUN suppressed',
                });
              },
            },
          };
        }
        return {
          transport: {
            host: process.env.MAIL_HOST || mailConfig.host,
            port: Number(process.env.MAIL_PORT || mailConfig.port),
            auth:
              process.env.MAIL_USER || mailConfig.user
                ? {
                    user: process.env.MAIL_USER || mailConfig.user,
                    pass: process.env.MAIL_PASS || mailConfig.pass,
                  }
                : undefined,
          },
        };
      },
    }),
  ],
  controllers: [MailSettingsController, DailyReportController],
  providers: [
    MailService,
    MailSettingsService,
    EmailTemplateAssignmentService,
    DailyReportService,
  ],
  exports: [
    MailService,
    MailSettingsService,
    EmailTemplateAssignmentService,
    DailyReportService,
  ],
})
export class MailModule {}
