import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';
import { EmailTemplateService } from 'src/email-template/email-template.service';
import { MailJobInterface } from 'src/mail/interface/mail-job.interface';
import { EmailTemplateAssignmentService } from 'src/mail/email-template-assignment.service';

@Injectable()
export class MailService {
  private readonly logger = new Logger('MailService');
  private readonly capturedEmails: Array<{
    to: string | string[];
    subject: string;
    html: string;
    from?: string;
    slug?: string;
    type?: string;
    timestamp: Date;
  }> = [];

  constructor(
    private readonly emailTemplateService: EmailTemplateService,
    private mailerService: MailerService,
    @Optional()
    private readonly assignmentService?: EmailTemplateAssignmentService,
  ) {}

  private isDryRun(): boolean {
    return (
      process.env.MAIL_DRY_RUN === 'true' ||
      process.env.MAIL_ENABLED === 'false' ||
      process.env.NODE_ENV === 'test'
    );
  }

  getCapturedEmails() {
    return [...this.capturedEmails];
  }

  clearCapturedEmails(): void {
    this.capturedEmails.length = 0;
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private isSafeImageUrl(url: string): boolean {
    const trimmed = url.trim();
    if (!trimmed) return false;
    return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/public/');
  }

  /**
   * Replace place holder
   * @param str
   * @param obj
   */
  stringInject(str = '', obj: Record<string, any> = {}) {
    let newStr = str;

    // Handle conditional blocks like {{#if imageUrl}} content {{/if}}
    const conditionalRegex = /{{#if\s+([^}]+)}}([\s\S]*?){{\/if}}/g;
    newStr = newStr.replace(conditionalRegex, (match, condition, content) => {
      const value = obj[condition];
      return value ? content : '';
    });

    // Replace regular placeholders {{key}}
    Object.keys(obj).forEach((key) => {
      const placeHolder = `{{${key}}}`;
      if (newStr.includes(placeHolder)) {
        const val =
          obj[key] !== undefined && obj[key] !== null ? String(obj[key]) : '';
        newStr = newStr.split(placeHolder).join(val);
      }
    });

    return newStr;
  }

  private formatFromAddress(sender?: string): string | undefined {
    const trimmed = sender?.trim();
    const fallbackEmail = process.env.MAIL_USER || 'noreply@artha.com';
    if (!trimmed) {
      return `"Artha" <${fallbackEmail}>`;
    }
    if (trimmed.includes('<') && trimmed.includes('>')) {
      return trimmed;
    }
    if (trimmed.includes('@')) {
      const displayName =
        process.env.MAIL_FROM && !process.env.MAIL_FROM.includes('@')
          ? process.env.MAIL_FROM
          : 'Artha';
      return `"${displayName}" <${trimmed}>`;
    }
    return `"${trimmed}" <${fallbackEmail}>`;
  }

  async sendMail(payload: MailJobInterface, type: string): Promise<boolean> {
    this.logger.log(
      `Attempting to send email to ${payload.to} with subject: ${payload.subject}`,
    );

    const { to, subject, slug, context = {} } = payload;
    let mailBody: any = null;

    if (this.assignmentService) {
      const resolved = await this.assignmentService.resolveForMail(slug);
      if (!resolved.isActive) {
        this.logger.log(
          `Email event '${slug}' is disabled in template assignments. Skipping send to ${to}.`,
        );
        return false;
      }
      if (resolved.template) {
        mailBody = resolved.template;
      }
    }

    if (!mailBody) {
      mailBody = await this.emailTemplateService.findBySlug(slug);
    }

    if (!mailBody) {
      this.logger.warn(`Email template with slug '${slug}' not found`);

      if (slug === 'notice-board-notification') {
        mailBody = await this.createDefaultNoticeBoardTemplate();
      }

      if (!mailBody) {
        this.logger.error(
          `Email template with slug '${slug}' not found and could not be created`,
        );
        return false;
      }
    }

    const resolvedSubject = mailBody.subject
      ? this.stringInject(mailBody.subject, context)
      : subject;
    const emailContent = this.stringInject(mailBody.body, context);

    try {
      this.logger.log(`Sending email to ${to}`);

      const mailOptions: any = {
        to,
        subject: resolvedSubject || subject,
        html: emailContent,
        from: this.formatFromAddress(mailBody.sender),
      };

      // Check if there's an image URL to attach
      if (
        context.imageUrl &&
        typeof context.imageUrl === 'string' &&
        this.isSafeImageUrl(context.imageUrl)
      ) {
        this.logger.log(`Email includes image: ${context.imageUrl}`);

        // Extract image name from URL
        const imageName = context.imageUrl.split('/').pop() || 'image.jpg';

        // If we have an image URL, include it as an attachment with a Content-ID
        mailOptions.attachments = [
          {
            filename: imageName,
            path: context.imageUrl,
            cid: 'notice-image', // Content ID to reference in the HTML
          },
        ];

        // Replace all occurrences of the image URL with the CID reference
        mailOptions.html = mailOptions.html.replace(
          new RegExp(this.escapeRegExp(context.imageUrl), 'g'),
          'cid:notice-image',
        );
      }

      if (this.isDryRun()) {
        this.capturedEmails.push({
          to,
          subject: mailOptions.subject,
          html: mailOptions.html,
          from: mailOptions.from,
          slug,
          type,
          timestamp: new Date(),
        });
        this.logger.log(
          `[MAIL_DRY_RUN] Suppressed real email to ${to} (subject: ${mailOptions.subject})`,
        );
        return true;
      }

      const result = await this.mailerService.sendMail(mailOptions);

      this.logger.log(
        `Email sent successfully to ${to}, messageId: ${result?.messageId || 'N/A'}`,
      );
      return true;
    } catch (error) {
      this.logger.error(
        `Failed to send email to ${to}: ${error.message}`,
        error.stack,
      );
      return false;
    }
  }

  async sendTestEmail(
    templateId: string,
    to: string,
    customContext: Record<string, any> = {},
  ): Promise<{ success: boolean; message: string }> {
    const template = await this.emailTemplateService.findOne(templateId);
    if (!template) {
      throw new NotFoundException(`Email template '${templateId}' not found`);
    }

    const defaultSampleContext: Record<string, any> = {
      name: 'Test User',
      username: 'test.user',
      date: new Date().toISOString().split('T')[0],
      expectedTime: '09:30 AM',
      gracePeriod: '60 minutes',
      noticeTitle: 'Sample System Notice',
      noticeDescription: 'This is a sample notice description for template testing.',
      link: 'https://artha.example.com/action',
      code: '123456',
      otp: '123456',
      totalActiveUsers: 25,
      presentCount: 22,
      clockedOutCount: 18,
      absentCount: 1,
      onLeaveTodayCount: 2,
      pendingLeaveApprovalsCount: 3,
      tasksCompletedTodayCount: 14,
      overdueTasksCount: 2,
      openTasksCount: 19,
      worklogsCount: 34,
      totalLoggedHours: '156.5',
      summaryHtml:
        '<p style="padding:12px;background:#f8fafc;border-radius:6px;">Sample Daily Summary Block</p>',
      ...customContext,
    };

    const subject = `[TEST] ${this.stringInject(template.subject, defaultSampleContext)}`;
    const html = this.stringInject(template.body, defaultSampleContext);

    const mailOptions: any = {
      to,
      subject,
      html,
      from: this.formatFromAddress(template.sender),
    };

    try {
      if (this.isDryRun()) {
        this.capturedEmails.push({
          to,
          subject,
          html,
          from: mailOptions.from,
          slug: template.slug,
          type: 'test',
          timestamp: new Date(),
        });
        this.logger.log(`[MAIL_DRY_RUN] Suppressed test email to ${to}`);
        return {
          success: true,
          message: `[DRY RUN] Test email captured for ${to} (not sent)`,
        };
      }
      await this.mailerService.sendMail(mailOptions);
      return { success: true, message: `Test email sent to ${to}` };
    } catch (error) {
      this.logger.error(`Test email failed: ${error.message}`);
      return { success: false, message: error.message || 'Failed to send test email' };
    }
  }

  private async createDefaultNoticeBoardTemplate() {
    try {
      this.logger.log('Creating default notice-board email template');
      await this.emailTemplateService.create({
        title: 'Notice Board Notification',
        sender: process.env.MAIL_FROM || 'noreply@artha.com',
        subject: 'Notice Board Notification',
        body: `
          <div style="font-family: Arial, sans-serif; line-height: 1.5;">
            <p>Dear {{name}},</p>
            <p>A new notice has been published.</p>
            <h2>{{noticeTitle}}</h2>
            <p>{{noticeDescription}}</p>
            {{#if imageUrl}}
              <p><img src="{{imageUrl}}" alt="Notice attachment" style="max-width: 100%; height: auto;" /></p>
            {{/if}}
            <p>This is an automated message, please do not reply to this email.</p>
          </div>
        `,
        isDefault: true,
      });
    } catch (error: any) {
      this.logger.warn(
        `Default notice-board template creation skipped: ${error?.message || error}`,
      );
    }

    return this.emailTemplateService.findBySlug('notice-board-notification');
  }
}
