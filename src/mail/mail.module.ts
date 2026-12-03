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
  host: 'smtp.mailtrap.io',
  port: 2525,
  user: process.env.MAIL_USER || '92a3a402cff43b',
  pass: process.env.MAIL_PASS || '7b68114288934b',
  from: 'truthycms',
  fromMail: 'truthycms@gmail.com',
  preview: true,
  secure: false,
  ignoreTLS: true,
  queueName: 'truthy-mail',
};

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
      useFactory: () => ({
        transport: {
          host: process.env.MAIL_HOST || mailConfig.host,
          port: process.env.MAIL_PORT || mailConfig.port,
          auth: {
            user: process.env.MAIL_USER || mailConfig.user,
            pass: process.env.MAIL_PASS || mailConfig.pass,
          },
        },
      }),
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
