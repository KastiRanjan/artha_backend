import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ServeStaticModule } from '@nestjs/serve-static';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WinstonModule } from 'nest-winston';
import {
  CookieResolver,
  HeaderResolver,
  I18nJsonParser,
  I18nModule,
  QueryResolver
} from 'nestjs-i18n';
import * as path from 'path';
import { join } from 'path';
import { AppController } from 'src/app.controller';
import { AuthModule } from 'src/auth/auth.module';
import { CustomValidationPipe } from 'src/common/pipes/custom-validation.pipe';
import { I18nExceptionFilterPipe } from 'src/common/pipes/i18n-exception-filter.pipe';
import { PermissionGuard } from 'src/common/guard/permission.guard';
import * as ormConfig from 'src/config/ormconfig';
import winstonConfig from 'src/config/winston';
import { DashboardModule } from 'src/dashboard/dashboard.module';
import { EmailTemplateModule } from 'src/email-template/email-template.module';
import { HolidayModule } from 'src/holiday/holiday.module';
import { LeaveModule } from 'src/leave/leave.module';
import { MailModule } from 'src/mail/mail.module';
import { PermissionsModule } from 'src/permission/permissions.module';
import { RefreshTokenModule } from 'src/refresh-token/refresh-token.module';
import { RolesModule } from 'src/role/roles.module';
import { TaskSuperModule } from 'src/task-super/task-super.module';
import { TodoTaskModule } from 'src/todo-task/todo-task.module';
import { TaskTypeModule } from 'src/task-type/task-type.module';
import { TodoTaskTitleModule } from 'src/todo-task-title/todo-task-title.module';
import { TwofaModule } from 'src/twofa/twofa.module';
import { WorkhourModule } from 'src/workhour/workhour.module';
import { AttendenceModule } from './attendence/attendence.module';
import { BillingModule } from './billing/billing.module';
import { CalendarModule } from './calendar/calendar.module';
import { CustomersModule } from './customers/customers.module';
import { NotificationModule } from './notification/notification.module';
import { ProjectsModule } from './projects/projects.module';
import { TaskGroupsModule } from './task-groups/task-groups.module';
import { TaskTemplateModule } from './task-template/task-template.module';
import { TasksModule } from './tasks/tasks.module';
import { UsersModule } from './users/users.module';
import { WorklogModule } from './worklog/worklog.module';
import { LeaveTypeModule } from './leave-type/leave-type.module';
import { NatureOfWorkModule } from './nature-of-work/nature-of-work.module';
import { BusinessSizeModule } from './business-size/business-size.module';
import { BusinessNatureModule } from './business-nature/business-nature.module';
import { LegalStatusModule } from './legal-status/legal-status.module';
import { NoticeBoardModule } from './notice-board/notice-board.module';
import { UploadModule } from './upload/upload.module';
import { DepartmentModule } from './department/department.module';
import { ProjectEvaluationModule } from './project-evaluation/project-evaluation.module';
import { ProjectSignoffModule } from './project-signoff/project-signoff.module';
import { DsaModule } from './dsa/dsa.module';
import { ClientReportModule } from './client-report/client-report.module';
import { ClientReportDocumentTypeModule } from './client-report-document-type/client-report-document-type.module';
import { AuditLogModule } from './audit-log/audit-log.module';
import { WorkingYearModule } from './working-year/working-year.module';
import { ClientGroupsModule } from './client-groups/client-groups.module';
import { PhonebookModule } from './phonebook/phonebook.module';
import { TrainingModule } from './training/training.module';
import { OcrModule } from './ocr/ocr.module';
import { McpModule } from './mcp/mcp.module';
// import { SocketTestGateway } from './socket-test.gateway';

// const appConfig = config.get('app');

@Module({
  imports: [
    ScheduleModule.forRoot(),
    WinstonModule.forRoot(winstonConfig),
    TypeOrmModule.forRootAsync({
      useFactory: () => ormConfig
    }),
    I18nModule.forRootAsync({
      useFactory: () => ({
        fallbackLanguage: 'en',
        parserOptions: {
          path: path.join(__dirname, '/i18n/'),
          watch: true
        }
      }),
      parser: I18nJsonParser,
      resolvers: [
        {
          use: QueryResolver,
          options: ['lang', 'locale', 'l']
        },
        new HeaderResolver(['x-custom-lang']),
        new CookieResolver(['lang', 'locale', 'l'])
      ]
    }),
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', 'public'),
      serveRoot: '/',
      exclude: [
        '/api*',
        '/socket.io*',
        '/mcp*',
        '/.well-known*',
        '/document/client-reports*',
        '/document/bank*',
        '/document/contract*',
        '/document/user*',
        '/document/dsa*',
        '/document/ocr*',
      ],
    }),
  AuthModule,
  RolesModule,
  PermissionsModule,
  MailModule,
  EmailTemplateModule,
  RefreshTokenModule,
  TwofaModule,
  DashboardModule,
  UsersModule,
  CustomersModule,
  ProjectsModule,
  TasksModule,
  TaskGroupsModule,
  TaskSuperModule,
  WorklogModule,
  TaskTemplateModule,
  AttendenceModule,
  NotificationModule,
  CalendarModule,
  HolidayModule,
  LeaveModule,
  LeaveTypeModule,
  WorkhourModule,
  NatureOfWorkModule,
  BusinessSizeModule,
  BusinessNatureModule,
  LegalStatusModule,
  BillingModule,
  TodoTaskModule,
  TaskTypeModule,
  TodoTaskTitleModule,
  NoticeBoardModule,
  UploadModule,
  DepartmentModule,
  ProjectEvaluationModule,
  ProjectSignoffModule,
  DsaModule,
  ClientReportModule,
  ClientReportDocumentTypeModule,
  AuditLogModule,
  WorkingYearModule,
  ClientGroupsModule,
  PhonebookModule,
  TrainingModule,
  OcrModule,
  McpModule
  ],
  providers: [
    {
      provide: APP_PIPE,
      useClass: CustomValidationPipe
    },
    {
      provide: APP_FILTER,
      useClass: I18nExceptionFilterPipe
    },
    {
      provide: APP_GUARD,
      useClass: PermissionGuard
    },
  ],
  controllers: [AppController]
})
export class AppModule {}
