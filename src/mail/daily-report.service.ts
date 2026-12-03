import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import * as moment from 'moment';
import { Repository } from 'typeorm';
import {
  DailyReportSettings,
  DailyReportChannelsConfig,
  DailyReportSectionsConfig,
} from './entities/daily-report-settings.entity';
import { DailyReportLog } from './entities/daily-report-log.entity';
import { UpdateDailyReportSettingsDto } from './dto/update-daily-report-settings.dto';
import { MailService } from './mail.service';
import { UserEntity } from 'src/auth/entity/user.entity';
import { UserStatusEnum } from 'src/auth/user-status.enum';
import { Attendance } from 'src/attendence/entities/attendence.entity';
import { Leave } from 'src/leave/entities/leave.entity';
import { Task } from 'src/tasks/entities/task.entity';
import { Worklog } from 'src/worklog/entities/worklog.entity';
import { Holiday } from 'src/holiday/entities/holiday.entity';
import { Project } from 'src/projects/entities/project.entity';

export interface UserWorkHourSummary {
  userId: string;
  name: string;
  hours: string;
  entries: number;
}

export interface DailyReportSummary {
  date: string;
  tillTime: string;
  asOfTime: string;
  isHoliday: boolean;
  holidayTitle?: string | null;
  holidayType?: string | null;
  totalActiveUsers: number;
  presentCount: number;
  clockedOutCount: number;
  absentCount: number;
  onLeaveTodayCount: number;
  pendingLeaveApprovalsCount: number;
  newLeaveRequestsTodayCount: number;
  projectsCreatedTodayCount: number;
  projectsStartedTodayCount: number;
  projectsCompletedTodayCount: number;
  projectsUpdatedTodayCount: number;
  activeProjectsCount: number;
  tasksCompletedTodayCount: number;
  overdueTasksCount: number;
  openTasksCount: number;
  worklogsCount: number;
  activeWorklogUsersCount: number;
  totalLoggedHours: string;
  userWorkHours: UserWorkHourSummary[];
  summaryHtml: string;
}

@Injectable()
export class DailyReportService implements OnModuleInit {
  private readonly logger = new Logger(DailyReportService.name);
  private readonly CRON_JOB_NAME = 'daily-admin-report';

  constructor(
    @InjectRepository(DailyReportSettings)
    private readonly settingsRepo: Repository<DailyReportSettings>,
    @InjectRepository(DailyReportLog)
    private readonly logRepo: Repository<DailyReportLog>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(Attendance)
    private readonly attendanceRepo: Repository<Attendance>,
    @InjectRepository(Leave)
    private readonly leaveRepo: Repository<Leave>,
    @InjectRepository(Task)
    private readonly taskRepo: Repository<Task>,
    @InjectRepository(Worklog)
    private readonly worklogRepo: Repository<Worklog>,
    @InjectRepository(Holiday)
    private readonly holidayRepo: Repository<Holiday>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    private readonly mailService: MailService,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  async onModuleInit() {
    try {
      const settings = await this.getSettings();
      this.syncCronJob(settings);
    } catch (error) {
      this.logger.error(`Failed to initialize daily report cron job: ${error.message}`);
    }
  }

  private syncCronJob(settings: DailyReportSettings) {
    try {
      const existing = this.schedulerRegistry.getCronJob(this.CRON_JOB_NAME);
      if (existing) {
        existing.stop();
        this.schedulerRegistry.deleteCronJob(this.CRON_JOB_NAME);
      }
    } catch {
      // Job not registered yet
    }

    if (!settings.enabled) {
      this.logger.log('Daily admin report scheduler is disabled');
      return;
    }

    try {
      const job = new CronJob(
        settings.cronSchedule || '0 18 * * 1-5',
        () => {
          this.sendDailyReport('scheduler').catch((err) =>
            this.logger.error(`Scheduled daily report failed: ${err.message}`),
          );
        },
        null,
        true,
        settings.timezone || 'Asia/Kathmandu',
      );
      this.schedulerRegistry.addCronJob(this.CRON_JOB_NAME, job);
      job.start();
      this.logger.log(
        `Daily admin report cron registered: "${settings.cronSchedule}" (${settings.timezone || 'Asia/Kathmandu'})`,
      );
    } catch (error) {
      this.logger.error(`Invalid cron expression '${settings.cronSchedule}': ${error.message}`);
    }
  }

  async getSettings(): Promise<DailyReportSettings> {
    let settings = await this.settingsRepo.findOne({
      where: { settingKey: 'daily_admin_report' },
    });

    if (!settings) {
      settings = this.settingsRepo.create({
        settingKey: 'daily_admin_report',
        enabled: false,
        cronSchedule: '0 18 * * 1-5',
        timezone: 'Asia/Kathmandu',
        channels: { email: true },
        recipientRoles: ['super_user', 'admin', 'administrator'],
        recipientEmails: [],
        includeSections: {
          attendance: true,
          projects: true,
          leaves: true,
          tasks: true,
          worklogs: true,
        },
      });
      settings = await this.settingsRepo.save(settings);
    }

    return settings;
  }

  async updateSettings(
    dto: UpdateDailyReportSettingsDto,
    user: UserEntity,
  ): Promise<DailyReportSettings> {
    const settings = await this.getSettings();

    if (dto.enabled !== undefined) settings.enabled = dto.enabled;
    if (dto.cronSchedule !== undefined) settings.cronSchedule = dto.cronSchedule;
    if (dto.timezone !== undefined) settings.timezone = dto.timezone;
    if (dto.channels !== undefined) {
      settings.channels = { ...(settings.channels || { email: true }), ...dto.channels };
    }
    if (dto.recipientRoles !== undefined) settings.recipientRoles = dto.recipientRoles;
    if (dto.recipientEmails !== undefined) settings.recipientEmails = dto.recipientEmails;
    if (dto.includeSections !== undefined) {
      settings.includeSections = {
        ...(settings.includeSections || {
          attendance: true,
          projects: true,
          leaves: true,
          tasks: true,
          worklogs: true,
        }),
        ...dto.includeSections,
      };
    }

    settings.lastModifiedBy = user.id;
    settings.lastModifiedAt = new Date();

    const updated = await this.settingsRepo.save(settings);
    this.syncCronJob(updated);
    return updated;
  }

  private formatTodayInTz(tz: string, date: Date = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }

  private formatTimeInTz(tz: string, date: Date = new Date()): string {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  }

  async generateSummary(
    dateStr?: string,
    sections?: DailyReportSectionsConfig,
  ): Promise<DailyReportSummary> {
    const settings = await this.getSettings();
    const tz = settings.timezone || 'Asia/Kathmandu';
    const now = new Date();
    const todayInTz = this.formatTodayInTz(tz, now);
    const targetDate = dateStr || todayInTz;
    const isToday = targetDate === todayInTz;

    const tillTime = isToday ? this.formatTimeInTz(tz, now) : 'End of Day';
    const asOfTime = `${targetDate} ${tillTime}`;

    const activeSections: DailyReportSectionsConfig = {
      attendance: true,
      projects: true,
      leaves: true,
      tasks: true,
      worklogs: true,
      ...(settings.includeSections || {}),
      ...(sections || {}),
    };

    // Check if targetDate is a Holiday
    const holiday = await this.holidayRepo.findOne({
      where: { date: targetDate },
    });

    if (holiday) {
      return {
        date: targetDate,
        tillTime,
        asOfTime,
        isHoliday: true,
        holidayTitle: holiday.title,
        holidayType: holiday.type,
        totalActiveUsers: 0,
        presentCount: 0,
        clockedOutCount: 0,
        absentCount: 0,
        onLeaveTodayCount: 0,
        pendingLeaveApprovalsCount: 0,
        newLeaveRequestsTodayCount: 0,
        projectsCreatedTodayCount: 0,
        projectsStartedTodayCount: 0,
        projectsCompletedTodayCount: 0,
        projectsUpdatedTodayCount: 0,
        activeProjectsCount: 0,
        tasksCompletedTodayCount: 0,
        overdueTasksCount: 0,
        openTasksCount: 0,
        worklogsCount: 0,
        activeWorklogUsersCount: 0,
        totalLoggedHours: '0.0',
        userWorkHours: [],
        summaryHtml: `<div style="padding: 16px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 6px; color: #92400e;">
          <strong>Holiday: ${holiday.title}</strong> (${holiday.type})<br/>
          Daily operational summary is not shown on holidays.
        </div>`,
      };
    }

    const startOfDay = moment(targetDate, 'YYYY-MM-DD').startOf('day').toDate();
    const endOfWindow = isToday ? now : moment(targetDate, 'YYYY-MM-DD').endOf('day').toDate();

    const totalActiveUsers = await this.userRepo.count({
      where: { status: UserStatusEnum.ACTIVE },
    });

    // Attendance metrics (up to target time)
    const todayAttendance = await this.attendanceRepo.find({
      where: { date: targetDate },
    });
    const presentUserIds = new Set(
      todayAttendance.filter((a) => Boolean(a.clockIn)).map((a) => a.userId),
    );
    const clockedOutCount = todayAttendance.filter((a) => Boolean(a.clockOut)).length;
    const presentCount = presentUserIds.size;

    // Leave metrics
    const onLeaveTodayCount = await this.leaveRepo
      .createQueryBuilder('leave')
      .where('leave.status = :status', { status: 'approved' })
      .andWhere('leave.startDate <= :targetDate', { targetDate })
      .andWhere('leave.endDate >= :targetDate', { targetDate })
      .getCount();

    const pendingLeaveApprovalsCount = await this.leaveRepo
      .createQueryBuilder('leave')
      .where('leave.status IN (:...statuses)', {
        statuses: ['pending', 'approved_by_manager'],
      })
      .getCount();

    const newLeaveRequestsTodayCount = await this.leaveRepo
      .createQueryBuilder('leave')
      .where('leave.createdAt BETWEEN :start AND :end', {
        start: startOfDay,
        end: endOfWindow,
      })
      .getCount();

    const absentCount = Math.max(0, totalActiveUsers - presentCount - onLeaveTodayCount);

    // Project metrics (up to target time)
    const projectsCreatedTodayCount = await this.projectRepo
      .createQueryBuilder('project')
      .where('project.createdAt BETWEEN :start AND :end', {
        start: startOfDay,
        end: endOfWindow,
      })
      .getCount();

    const projectsStartedTodayCount = await this.projectRepo
      .createQueryBuilder('project')
      .where('project.startingDate = :targetDate', { targetDate })
      .getCount();

    const projectsCompletedTodayCount = await this.projectRepo
      .createQueryBuilder('project')
      .where('project.completedAt BETWEEN :start AND :end', {
        start: startOfDay,
        end: endOfWindow,
      })
      .getCount();

    const projectsUpdatedTodayCount = await this.projectRepo
      .createQueryBuilder('project')
      .where('project.updatedAt BETWEEN :start AND :end', {
        start: startOfDay,
        end: endOfWindow,
      })
      .getCount();

    const activeProjectsCount = await this.projectRepo.count({
      where: { status: 'active' },
    });

    // Task metrics (up to target time)
    const tasksCompletedTodayCount = await this.taskRepo
      .createQueryBuilder('task')
      .where('task.status = :done', { done: 'done' })
      .andWhere('task.completedAt BETWEEN :start AND :end', {
        start: startOfDay,
        end: endOfWindow,
      })
      .getCount();

    const openTasksCount = await this.taskRepo
      .createQueryBuilder('task')
      .where('task.status IN (:...statuses)', { statuses: ['open', 'in_progress'] })
      .getCount();

    const overdueTasksCount = await this.taskRepo
      .createQueryBuilder('task')
      .where('task.status != :done', { done: 'done' })
      .andWhere('task.dueDate IS NOT NULL')
      .andWhere('task.dueDate < :now', { now: startOfDay })
      .getCount();

    // Worklog & User Work Hours metrics (up to target time)
    const todayWorklogs = await this.worklogRepo
      .createQueryBuilder('worklog')
      .leftJoinAndSelect('worklog.user', 'user')
      .where('worklog.startTime BETWEEN :start AND :end', {
        start: startOfDay,
        end: endOfWindow,
      })
      .getMany();

    let totalMinutes = 0;
    const userWorkMap = new Map<string, { name: string; minutes: number; entries: number }>();

    for (const w of todayWorklogs) {
      let mins = 0;
      if (w.startTime) {
        const endRef = w.endTime ? new Date(w.endTime) : endOfWindow;
        const diffMs = endRef.getTime() - new Date(w.startTime).getTime();
        if (diffMs > 0) {
          mins = diffMs / 60000;
        }
      }
      totalMinutes += mins;

      if (w.user?.id) {
        const current = userWorkMap.get(w.user.id) || {
          name: w.user.name || w.user.username || w.user.email || 'User',
          minutes: 0,
          entries: 0,
        };
        current.minutes += mins;
        current.entries += 1;
        userWorkMap.set(w.user.id, current);
      }
    }

    const totalLoggedHours = (totalMinutes / 60).toFixed(1);
    const userWorkHours: UserWorkHourSummary[] = Array.from(userWorkMap.entries())
      .map(([userId, info]) => ({
        userId,
        name: info.name,
        hours: (info.minutes / 60).toFixed(1),
        entries: info.entries,
      }))
      .sort((a, b) => parseFloat(b.hours) - parseFloat(a.hours));

    const summaryPayload: Omit<DailyReportSummary, 'summaryHtml'> = {
      date: targetDate,
      tillTime,
      asOfTime,
      isHoliday: false,
      holidayTitle: null,
      holidayType: null,
      totalActiveUsers,
      presentCount,
      clockedOutCount,
      absentCount,
      onLeaveTodayCount,
      pendingLeaveApprovalsCount,
      newLeaveRequestsTodayCount,
      projectsCreatedTodayCount,
      projectsStartedTodayCount,
      projectsCompletedTodayCount,
      projectsUpdatedTodayCount,
      activeProjectsCount,
      tasksCompletedTodayCount,
      overdueTasksCount,
      openTasksCount,
      worklogsCount: todayWorklogs.length,
      activeWorklogUsersCount: userWorkHours.length,
      totalLoggedHours,
      userWorkHours,
    };

    const summaryHtml = this.buildSummaryHtml(summaryPayload, activeSections);

    return {
      ...summaryPayload,
      summaryHtml,
    };
  }

  private buildSummaryHtml(
    data: Omit<DailyReportSummary, 'summaryHtml'>,
    sections: DailyReportSectionsConfig,
  ): string {
    const blocks: string[] = [
      `<div style="margin-bottom: 14px; font-size: 12px; color: #64748b;">Summary compiled up to: <strong>${data.asOfTime}</strong></div>`,
    ];

    if (sections.attendance) {
      blocks.push(`
        <div style="margin-bottom: 14px; padding: 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
          <h3 style="margin: 0 0 10px; font-size: 14px; color: #0f172a;">Attendance</h3>
          <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <tr><td style="padding: 4px 0; color: #475569;">Active Staff</td><td style="padding: 4px 0; text-align: right; font-weight: 600;">${data.totalActiveUsers}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Present (Clocked In)</td><td style="padding: 4px 0; text-align: right; font-weight: 600; color: #16a34a;">${data.presentCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Clocked Out</td><td style="padding: 4px 0; text-align: right; font-weight: 600;">${data.clockedOutCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Absent (Not on Leave)</td><td style="padding: 4px 0; text-align: right; font-weight: 600; color: #dc2626;">${data.absentCount}</td></tr>
          </table>
        </div>`);
    }

    if (sections.projects !== false) {
      blocks.push(`
        <div style="margin-bottom: 14px; padding: 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
          <h3 style="margin: 0 0 10px; font-size: 14px; color: #0f172a;">Projects</h3>
          <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <tr><td style="padding: 4px 0; color: #475569;">Active Projects</td><td style="padding: 4px 0; text-align: right; font-weight: 600;">${data.activeProjectsCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Created Today</td><td style="padding: 4px 0; text-align: right; font-weight: 600; color: #2563eb;">${data.projectsCreatedTodayCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Started Today</td><td style="padding: 4px 0; text-align: right; font-weight: 600;">${data.projectsStartedTodayCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Progress / Status Updated Today</td><td style="padding: 4px 0; text-align: right; font-weight: 600;">${data.projectsUpdatedTodayCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Completed Today</td><td style="padding: 4px 0; text-align: right; font-weight: 600; color: #16a34a;">${data.projectsCompletedTodayCount}</td></tr>
          </table>
        </div>`);
    }

    if (sections.leaves) {
      blocks.push(`
        <div style="margin-bottom: 14px; padding: 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
          <h3 style="margin: 0 0 10px; font-size: 14px; color: #0f172a;">Leaves</h3>
          <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <tr><td style="padding: 4px 0; color: #475569;">On Approved Leave Today</td><td style="padding: 4px 0; text-align: right; font-weight: 600;">${data.onLeaveTodayCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">New Leave Requests Today</td><td style="padding: 4px 0; text-align: right; font-weight: 600;">${data.newLeaveRequestsTodayCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Pending Leave Approvals</td><td style="padding: 4px 0; text-align: right; font-weight: 600; color: #d97706;">${data.pendingLeaveApprovalsCount}</td></tr>
          </table>
        </div>`);
    }

    if (sections.tasks) {
      blocks.push(`
        <div style="margin-bottom: 14px; padding: 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
          <h3 style="margin: 0 0 10px; font-size: 14px; color: #0f172a;">Tasks</h3>
          <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <tr><td style="padding: 4px 0; color: #475569;">Completed Today</td><td style="padding: 4px 0; text-align: right; font-weight: 600; color: #16a34a;">${data.tasksCompletedTodayCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Open / In Progress</td><td style="padding: 4px 0; text-align: right; font-weight: 600;">${data.openTasksCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Overdue Tasks</td><td style="padding: 4px 0; text-align: right; font-weight: 600; color: #dc2626;">${data.overdueTasksCount}</td></tr>
          </table>
        </div>`);
    }

    if (sections.worklogs) {
      const topUsersRows = data.userWorkHours
        .slice(0, 10)
        .map(
          (u) =>
            `<tr><td style="padding: 3px 0; color: #475569;">${u.name} (${u.entries} logs)</td><td style="padding: 3px 0; text-align: right; font-weight: 600;">${u.hours} hrs</td></tr>`,
        )
        .join('');

      blocks.push(`
        <div style="margin-bottom: 14px; padding: 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
          <h3 style="margin: 0 0 10px; font-size: 14px; color: #0f172a;">Worklogs &amp; User Work Hours</h3>
          <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <tr><td style="padding: 4px 0; color: #475569;">Worklogs Submitted</td><td style="padding: 4px 0; text-align: right; font-weight: 600;">${data.worklogsCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Users Who Logged Work</td><td style="padding: 4px 0; text-align: right; font-weight: 600;">${data.activeWorklogUsersCount}</td></tr>
            <tr><td style="padding: 4px 0; color: #475569;">Total Logged Hours</td><td style="padding: 4px 0; text-align: right; font-weight: 600; color: #2563eb;">${data.totalLoggedHours} hrs</td></tr>
          </table>
          ${
            topUsersRows
              ? `<div style="margin-top: 10px; padding-top: 8px; border-top: 1px solid #e2e8f0;"><div style="font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 4px;">User Work Hours Breakdown</div><table style="width: 100%; border-collapse: collapse; font-size: 12px;">${topUsersRows}</table></div>`
              : ''
          }
        </div>`);
    }

    return blocks.join('\n');
  }

  private async resolveEmailRecipients(
    settings: DailyReportSettings,
  ): Promise<Array<{ email: string; name: string }>> {
    const recipientMap = new Map<string, string>();

    if (settings.recipientRoles && settings.recipientRoles.length > 0) {
      const normalizedRoles = settings.recipientRoles.map((r) => r.toLowerCase());
      const users = await this.userRepo
        .createQueryBuilder('user')
        .leftJoinAndSelect('user.role', 'role')
        .where('user.status = :status', { status: UserStatusEnum.ACTIVE })
        .andWhere('LOWER(role.name) IN (:...roles)', { roles: normalizedRoles })
        .getMany();

      for (const u of users) {
        if (u.email) {
          recipientMap.set(u.email.toLowerCase(), u.name || u.username || 'Admin');
        }
      }
    }

    if (settings.recipientEmails && settings.recipientEmails.length > 0) {
      for (const email of settings.recipientEmails) {
        const trimmed = email.trim();
        if (trimmed && !recipientMap.has(trimmed.toLowerCase())) {
          recipientMap.set(trimmed.toLowerCase(), 'Admin');
        }
      }
    }

    return Array.from(recipientMap.entries()).map(([email, name]) => ({ email, name }));
  }

  async sendDailyReport(
    triggeredBy: 'scheduler' | 'manual' = 'manual',
    dateStr?: string,
  ): Promise<DailyReportLog[]> {
    const settings = await this.getSettings();
    const summary = await this.generateSummary(dateStr, settings.includeSections);
    const channels: DailyReportChannelsConfig = settings.channels || { email: true };
    const logs: DailyReportLog[] = [];

    if (summary.isHoliday) {
      const skippedLog = await this.logRepo.save(
        this.logRepo.create({
          reportDate: summary.date,
          channel: 'email',
          recipients: [],
          status: 'skipped',
          summarySnapshot: {
            isHoliday: true,
            holidayTitle: summary.holidayTitle,
            asOfTime: summary.asOfTime,
          },
          errorMessage: `Skipped: Holiday (${summary.holidayTitle})`,
          triggeredBy,
        }),
      );
      this.logger.log(
        `Daily admin report skipped on ${summary.date} (Holiday: ${summary.holidayTitle})`,
      );
      return [skippedLog];
    }

    // Email channel (extensible for whatsapp/viber/messenger later)
    if (channels.email !== false) {
      const recipients = await this.resolveEmailRecipients(settings);
      const sentTo: string[] = [];
      const errors: string[] = [];

      if (recipients.length === 0) {
        errors.push('No active admin recipients matched configured roles or emails.');
      } else {
        const results = await Promise.allSettled(
          recipients.map(async (recipient) => {
            const ok = await this.mailService.sendMail(
              {
                to: recipient.email,
                subject: `Daily System Summary Report - ${summary.date} (Till ${summary.tillTime})`,
                slug: 'daily-admin-report',
                context: {
                  name: recipient.name,
                  ...summary,
                },
              },
              'daily-report',
            );
            return { email: recipient.email, ok };
          }),
        );

        for (const res of results) {
          if (res.status === 'fulfilled' && res.value.ok) {
            sentTo.push(res.value.email);
          } else if (res.status === 'fulfilled') {
            errors.push(`Failed to deliver to ${res.value.email}`);
          } else {
            errors.push(res.reason?.message || 'Unknown mail delivery error');
          }
        }
      }

      let status: 'success' | 'partial' | 'failed' = 'success';
      if (sentTo.length === 0) {
        status = 'failed';
      } else if (errors.length > 0) {
        status = 'partial';
      }

      const log = await this.logRepo.save(
        this.logRepo.create({
          reportDate: summary.date,
          channel: 'email',
          recipients: recipients.map((r) => r.email),
          status,
          summarySnapshot: {
            asOfTime: summary.asOfTime,
            totalActiveUsers: summary.totalActiveUsers,
            presentCount: summary.presentCount,
            onLeaveTodayCount: summary.onLeaveTodayCount,
            pendingLeaveApprovalsCount: summary.pendingLeaveApprovalsCount,
            projectsCreatedTodayCount: summary.projectsCreatedTodayCount,
            projectsCompletedTodayCount: summary.projectsCompletedTodayCount,
            projectsUpdatedTodayCount: summary.projectsUpdatedTodayCount,
            tasksCompletedTodayCount: summary.tasksCompletedTodayCount,
            overdueTasksCount: summary.overdueTasksCount,
            totalLoggedHours: summary.totalLoggedHours,
          },
          errorMessage: errors.length > 0 ? errors.join('; ') : null,
          triggeredBy,
        }),
      );
      logs.push(log);
    }

    settings.lastRunAt = new Date();
    await this.settingsRepo.save(settings);

    return logs;
  }

  async getLogs(limit = 20): Promise<DailyReportLog[]> {
    return this.logRepo.find({
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }
}
