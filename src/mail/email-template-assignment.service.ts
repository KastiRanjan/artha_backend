import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EmailTemplateAssignment } from './entities/email-template-assignment.entity';
import { EmailTemplateEntity } from 'src/email-template/entities/email-template.entity';
import { UpdateTemplateAssignmentDto } from './dto/update-template-assignment.dto';
import { UserEntity } from 'src/auth/entity/user.entity';

interface SystemEventSeed {
  eventKey: string;
  eventLabel: string;
  category: string;
  description: string;
  defaultSlug: string;
  availableVariables: string[];
}

const SYSTEM_EMAIL_EVENTS: SystemEventSeed[] = [
  {
    eventKey: 'clock_in_reminder',
    eventLabel: 'Attendance Clock-In Reminder',
    category: 'Attendance',
    description: 'Sent to employees who have not clocked in after the configured grace period.',
    defaultSlug: 'clock-in-reminder',
    availableVariables: ['name', 'expectedTime', 'gracePeriod', 'date'],
  },
  {
    eventKey: 'clock_out_reminder',
    eventLabel: 'Attendance Clock-Out Reminder',
    category: 'Attendance',
    description: 'Sent to employees who have not clocked out after the configured grace period.',
    defaultSlug: 'clock-out-reminder',
    availableVariables: ['name', 'expectedTime', 'gracePeriod', 'date'],
  },
  {
    eventKey: 'notice_board_notification',
    eventLabel: 'Notice Board Announcement',
    category: 'Communication',
    description: 'Sent to staff when a new notice is published on the Notice Board.',
    defaultSlug: 'notice-board-notification',
    availableVariables: ['name', 'noticeTitle', 'noticeDescription', 'imageUrl'],
  },
  {
    eventKey: 'activate_account',
    eventLabel: 'Account Activation',
    category: 'Authentication',
    description: 'Sent to newly registered users to activate their account.',
    defaultSlug: 'activate-account',
    availableVariables: ['name', 'username', 'link'],
  },
  {
    eventKey: 'two_factor_authentication',
    eventLabel: 'Two-Factor Authentication (2FA)',
    category: 'Authentication',
    description: 'Sent with a verification code when 2FA login is triggered.',
    defaultSlug: 'two-factor-authentication',
    availableVariables: ['name', 'code', 'otp'],
  },
  {
    eventKey: 'reset_password',
    eventLabel: 'Password Reset',
    category: 'Authentication',
    description: 'Sent when a user requests a password reset link.',
    defaultSlug: 'reset-password',
    availableVariables: ['name', 'link'],
  },
  {
    eventKey: 'new_user_set_password',
    eventLabel: 'New User Set Password',
    category: 'Authentication',
    description: 'Sent when an administrator creates a new user account.',
    defaultSlug: 'new-user-set-password',
    availableVariables: ['name', 'username', 'link'],
  },
  {
    eventKey: 'client_password_reset',
    eventLabel: 'Client Portal Password Reset',
    category: 'Client Portal',
    description: 'Sent when a client portal user requests a password reset.',
    defaultSlug: 'client-password-reset',
    availableVariables: ['name', 'link'],
  },
  {
    eventKey: 'daily_admin_report',
    eventLabel: 'Daily Admin Summary Report',
    category: 'Reports',
    description: 'Automated daily summary of attendance, leaves, tasks, and worklogs sent to admins.',
    defaultSlug: 'daily-admin-report',
    availableVariables: [
      'name',
      'date',
      'tillTime',
      'asOfTime',
      'totalActiveUsers',
      'presentCount',
      'clockedOutCount',
      'absentCount',
      'onLeaveTodayCount',
      'pendingLeaveApprovalsCount',
      'projectsCreatedTodayCount',
      'projectsStartedTodayCount',
      'projectsCompletedTodayCount',
      'projectsUpdatedTodayCount',
      'activeProjectsCount',
      'tasksCompletedTodayCount',
      'overdueTasksCount',
      'openTasksCount',
      'worklogsCount',
      'activeWorklogUsersCount',
      'totalLoggedHours',
      'summaryHtml',
    ],
  },
];

@Injectable()
export class EmailTemplateAssignmentService implements OnModuleInit {
  private readonly logger = new Logger(EmailTemplateAssignmentService.name);

  constructor(
    @InjectRepository(EmailTemplateAssignment)
    private readonly assignmentRepo: Repository<EmailTemplateAssignment>,
    @InjectRepository(EmailTemplateEntity)
    private readonly templateRepo: Repository<EmailTemplateEntity>,
  ) {}

  async onModuleInit() {
    try {
      await this.ensureDailyReportDefaultTemplate();
      await this.seedSystemEvents();
    } catch (error) {
      this.logger.error(`Failed to initialize email template assignments: ${error.message}`);
    }
  }

  private async ensureDailyReportDefaultTemplate() {
    const existing = await this.templateRepo.findOne({
      where: { slug: 'daily-admin-report' },
    });
    if (existing) return;

    const smtpEmail = process.env.MAIL_USER || 'noreply@artha.com';
    const template = this.templateRepo.create({
      title: 'Daily Admin Summary Report',
      slug: 'daily-admin-report',
      sender: `"Artha" <${smtpEmail}>`,
      subject: 'Daily System Summary Report - {{date}} (Till {{tillTime}})',
      isDefault: true,
      body: `<div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 680px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
  <div style="background: #1677ff; color: #ffffff; padding: 20px 24px;">
    <h2 style="margin: 0; font-size: 20px;">Daily Admin Summary Report</h2>
    <p style="margin: 4px 0 0; opacity: 0.9; font-size: 13px;">Report Date: {{date}} &bull; As of {{tillTime}}</p>
  </div>
  <div style="padding: 24px;">
    <p style="margin-top: 0; color: #374151;">Hello {{name}},</p>
    <p style="color: #4b5563;">Here is today's overall operational summary across attendance, leaves, tasks, and worklogs:</p>
    {{summaryHtml}}
    <p style="margin-top: 24px; font-size: 12px; color: #6b7280;">
      This is an automated daily report generated by Artha.
    </p>
  </div>
</div>`,
    });
    await this.templateRepo.save(template);
    this.logger.log('Seeded default daily-admin-report email template');
  }

  private async seedSystemEvents() {
    for (const seed of SYSTEM_EMAIL_EVENTS) {
      const existing = await this.assignmentRepo.findOne({
        where: { eventKey: seed.eventKey },
      });

      if (!existing) {
        const matchedTemplate = await this.templateRepo.findOne({
          where: { slug: seed.defaultSlug },
        });
        const record = this.assignmentRepo.create({
          ...seed,
          templateId: matchedTemplate ? matchedTemplate.id : null,
          isActive: true,
        });
        await this.assignmentRepo.save(record);
      } else {
        // Keep metadata/variables up to date without overwriting user's templateId or isActive
        let changed = false;
        if (existing.eventLabel !== seed.eventLabel) {
          existing.eventLabel = seed.eventLabel;
          changed = true;
        }
        if (existing.category !== seed.category) {
          existing.category = seed.category;
          changed = true;
        }
        if (existing.description !== seed.description) {
          existing.description = seed.description;
          changed = true;
        }
        if (JSON.stringify(existing.availableVariables) !== JSON.stringify(seed.availableVariables)) {
          existing.availableVariables = seed.availableVariables;
          changed = true;
        }
        if (!existing.templateId) {
          const matchedTemplate = await this.templateRepo.findOne({
            where: { slug: seed.defaultSlug },
          });
          if (matchedTemplate) {
            existing.templateId = matchedTemplate.id;
            changed = true;
          }
        }
        if (changed) {
          await this.assignmentRepo.save(existing);
        }
      }
    }
  }

  async findAll(): Promise<EmailTemplateAssignment[]> {
    return this.assignmentRepo.find({
      relations: ['template'],
      order: { category: 'ASC', eventLabel: 'ASC' },
    });
  }

  async updateAssignment(
    eventKey: string,
    dto: UpdateTemplateAssignmentDto,
    user: UserEntity,
  ): Promise<EmailTemplateAssignment> {
    const assignment = await this.assignmentRepo.findOne({
      where: { eventKey },
      relations: ['template'],
    });
    if (!assignment) {
      throw new NotFoundException(`Email event '${eventKey}' not found`);
    }

    if (dto.templateId !== undefined) {
      if (dto.templateId === null) {
        assignment.templateId = null;
        assignment.template = null;
      } else {
        const template = await this.templateRepo.findOne({ where: { id: dto.templateId } });
        if (!template) {
          throw new NotFoundException(`Email template '${dto.templateId}' not found`);
        }
        assignment.templateId = template.id;
        assignment.template = template;
      }
    }

    if (dto.isActive !== undefined) {
      assignment.isActive = dto.isActive;
    }

    assignment.lastModifiedBy = user.id;
    assignment.lastModifiedAt = new Date();

    await this.assignmentRepo.save(assignment);
    return this.assignmentRepo.findOne({
      where: { eventKey },
      relations: ['template'],
    });
  }

  async resolveForMail(slugOrEventKey: string): Promise<{
    isActive: boolean;
    template: EmailTemplateEntity | null;
  }> {
    const assignment = await this.assignmentRepo.findOne({
      where: [{ eventKey: slugOrEventKey }, { defaultSlug: slugOrEventKey }],
      relations: ['template'],
    });

    if (!assignment) {
      return { isActive: true, template: null };
    }

    return {
      isActive: assignment.isActive,
      template: assignment.template || null,
    };
  }
}
