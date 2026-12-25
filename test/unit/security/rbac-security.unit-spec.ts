import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { SuperAdminGuard } from '../../../src/common/guard/super-admin.guard';
import { AuditContext } from '../../../src/audit-log/audit-context';
import { redactSensitiveFields } from '../../../src/audit-log/audit-log.config';
import { MailService } from '../../../src/mail/mail.service';
import { JwtTwoFactorStrategy } from '../../../src/common/strategy/jwt-two-factor.strategy';
import { UserStatusEnum } from '../../../src/auth/user-status.enum';
import { NotificationController } from '../../../src/notification/notification.controller';

function makeContext(user: any): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as any;
}

describe('Security & RBAC Matrix (All 5 Roles + Mail Dry-Run + Audit Context)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe('SuperAdminGuard (strict superuser-only enforcement)', () => {
    const guard = new SuperAdminGuard();

    it('allows canonical superuser role', () => {
      const ctx = makeContext({ id: 'u1', role: { name: 'superuser' } });
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it.each(['administrator', 'admin', 'projectmanager', 'auditsenior', 'auditjunior', ''])(
      'rejects non-superuser role "%s" with 403 Forbidden',
      (roleName) => {
        const ctx = makeContext({ id: 'u2', role: { name: roleName } });
        expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
      },
    );

    it('rejects unauthenticated request with 401 Unauthorized', () => {
      const ctx = makeContext(undefined);
      expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
    });
  });

  describe('JwtTwoFactorStrategy (deactivated user rejection)', () => {
    it('rejects inactive/blocked user even with valid JWT payload', async () => {
      const userRepo = {
        findOne: jest.fn().mockResolvedValue({
          id: 'u-blocked',
          status: UserStatusEnum.INACTIVE,
          isTwoFAEnabled: false,
          role: { name: 'superuser', permission: [] },
        }),
      };
      const strategy = new JwtTwoFactorStrategy(userRepo as any);
      await expect(
        strategy.validate({ subject: 'u-blocked', isTwoFAAuthenticated: true } as any),
      ).rejects.toThrow();
    });

    it('allows active user with valid JWT payload', async () => {
      const activeUser = {
        id: 'u-active',
        status: UserStatusEnum.ACTIVE,
        isTwoFAEnabled: false,
        role: { name: 'auditsenior', permission: [] },
      };
      const userRepo = { findOne: jest.fn().mockResolvedValue(activeUser) };
      const strategy = new JwtTwoFactorStrategy(userRepo as any);
      await expect(
        strategy.validate({ subject: 'u-active', isTwoFAAuthenticated: true } as any),
      ).resolves.toEqual(activeUser);
    });
  });

  describe('NotificationController IDOR & admin gating', () => {
    const mockService: any = {
      getUserNotifications: jest.fn().mockResolvedValue([]),
      getPushSubscribers: jest.fn().mockResolvedValue([]),
    };
    const controller = new NotificationController(mockService);

    it('blocks non-admin user from reading another user notifications', () => {
      const req = { user: { id: 'user-a', role: { name: 'auditjunior' } } };
      expect(() => controller.getUserNotifications('user-b', undefined, req)).toThrow(
        ForbiddenException,
      );
    });

    it('allows user to read own notifications', () => {
      const req = { user: { id: 'user-a', role: { name: 'auditjunior' } } };
      controller.getUserNotifications('user-a', undefined, req);
      expect(mockService.getUserNotifications).toHaveBeenCalledWith('user-a', undefined);
    });

    it('blocks non-admin from listing push subscribers', () => {
      const req = { user: { id: 'user-a', role: { name: 'projectmanager' } } };
      expect(() => controller.getPushSubscribers(req)).toThrow(ForbiddenException);
    });
  });

  describe('MailService dry-run safety (ZERO real emails sent)', () => {
    it('captures rendered email in memory and never calls SMTP transport when MAIL_DRY_RUN=true', async () => {
      process.env.MAIL_DRY_RUN = 'true';
      const mailerService = { sendMail: jest.fn() };
      const templateService = {
        findBySlug: jest.fn().mockResolvedValue({
          subject: 'Hello {{name}}',
          body: '<p>Task {{task}} assigned</p>',
          sender: 'noreply@artha.test',
        }),
      };
      const mailService = new MailService(templateService as any, mailerService as any);
      const sent = await mailService.sendMail(
        {
          to: 'user@example.com',
          subject: 'Fallback',
          slug: 'task-assigned',
          context: { name: 'Alice', task: 'Audit FY82' },
        } as any,
        'system',
      );
      expect(sent).toBe(true);
      expect(mailerService.sendMail).not.toHaveBeenCalled();
      const captured = mailService.getCapturedEmails();
      expect(captured).toHaveLength(1);
      expect(captured[0].subject).toBe('Hello Alice');
      expect(captured[0].html).toContain('Audit FY82');
    });
  });

  describe('AuditContext AsyncLocalStorage isolation & secret redaction', () => {
    it('isolates concurrent request contexts without cross-request actor bleed', async () => {
      const results = await Promise.all([
        AuditContext.run({ userId: 'user-1', userName: 'Alice' }, async () => {
          await new Promise((r) => setTimeout(r, 25));
          return { id: AuditContext.getUserId(), name: AuditContext.getUserName() };
        }),
        AuditContext.run({ userId: 'user-2', userName: 'Bob' }, async () => {
          await new Promise((r) => setTimeout(r, 10));
          return { id: AuditContext.getUserId(), name: AuditContext.getUserName() };
        }),
      ]);
      expect(results).toEqual([
        { id: 'user-1', name: 'Alice' },
        { id: 'user-2', name: 'Bob' },
      ]);
    });

    it('recursively redacts API keys, secrets, passwords, and tokens', () => {
      const redacted = redactSensitiveFields({
        name: 'AI Auditor',
        password: 'plain-password',
        nested: {
          apiKey: 'secret-key',
          clientSecret: 'super-secret',
          safe: 'visible',
        },
        headers: {
          authorization: 'Bearer xyz',
          'x-mcp-api-secret': 'shh',
        },
      });
      expect(redacted?.password).toBe('[REDACTED]');
      expect(redacted?.nested.apiKey).toBe('[REDACTED]');
      expect(redacted?.nested.clientSecret).toBe('[REDACTED]');
      expect(redacted?.nested.safe).toBe('visible');
      expect(redacted?.headers.authorization).toBe('[REDACTED]');
      expect(redacted?.headers['x-mcp-api-secret']).toBe('[REDACTED]');
    });
  });
});
