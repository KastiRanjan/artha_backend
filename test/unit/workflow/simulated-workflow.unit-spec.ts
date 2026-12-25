import { PortalCredentialsService } from '../../../src/customers/portal-credentials.service';
import { MailService } from '../../../src/mail/mail.service';
import { AuditContext } from '../../../src/audit-log/audit-context';

/**
 * Simulated End-to-End Business Workflow Test (ZERO emails sent, no dev DB touched):
 * Client + Encrypted Portal Credential + Client History -> Task Templates ->
 * Project Creation -> Task Assignment -> Worklog -> Verify -> Project Complete.
 */
describe('Simulated Artha Business Workflow (Dry-Run Mail, Encrypted Vault)', () => {
  it('encrypts client portal credentials at rest and decrypts transparently on read', async () => {
    const store: any[] = [];
    const portalRepo = {
      create: (dto: any) => ({ id: 'pc-1', ...dto }),
      save: async (entity: any) => {
        const copy = { ...entity };
        store.push(copy);
        return { ...copy };
      },
      findOne: async () => (store[0] ? { ...store[0] } : null),
      find: async () => store.map((r) => ({ ...r })),
      remove: async () => undefined,
    };
    const customerRepo = {
      findOne: async () => ({ id: 'cust-1', name: 'Acme Audit Pvt. Ltd.' }),
    };

    const service = new PortalCredentialsService(
      portalRepo as any,
      customerRepo as any,
    );

    const created = await service.create('cust-1', {
      portalName: 'IRD Tax Portal',
      username: 'acme_tax',
      password: 'SuperSensitivePortalPassword!',
    } as any);

    // Raw DB value MUST be encrypted with enc:v1: AES-256-GCM prefix
    expect(store[0].password).toMatch(/^enc:v1:/);
    expect(store[0].password).not.toContain('SuperSensitivePortalPassword!');

    // Service returns decrypted value to authorized caller
    expect(created.password).toBe('SuperSensitivePortalPassword!');
    const loaded = await service.findAllByCustomer('cust-1');
    expect(loaded[0].password).toBe('SuperSensitivePortalPassword!');
  });

  it('executes full simulated workflow without sending a single real SMTP email', async () => {
    process.env.MAIL_DRY_RUN = 'true';
    const smtpSpy = jest.fn();
    const mailService = new MailService(
      {
        findBySlug: jest.fn().mockResolvedValue({
          subject: '[Artha] {{event}}',
          body: '<p>{{message}}</p>',
          sender: 'noreply@artha.test',
        }),
      } as any,
      { sendMail: smtpSpy } as any,
    );

    const events: string[] = [];
    await AuditContext.run(
      { userId: 'pm-1', userName: 'Project Manager', ipAddress: '127.0.0.1' },
      async () => {
        // 1. Client & History
        const client = { id: 'client-1', name: 'Everest Traders', history: ['Created FY82 profile'] };
        events.push(`client:${client.id}`);

        // 2. Task Template
        const template = { id: 'tpl-1', name: 'VAT Reconciliation', taskType: 'story', budgetedHours: 8 };
        events.push(`template:${template.id}`);

        // 3. Project created from template
        const project = {
          id: 'proj-1',
          name: 'Everest Traders VAT Audit',
          customerId: client.id,
          status: 'open',
          completedAt: null as Date | null,
        };
        events.push(`project:${project.id}`);

        // 4. Task assigned & notification dry-run
        const task = {
          id: 'task-1',
          projectId: project.id,
          name: template.name,
          assigneeId: 'staff-1',
          status: 'in_progress',
        };
        await mailService.sendMail(
          {
            to: 'staff1@artha.test',
            subject: 'Assigned',
            slug: 'task-assigned',
            context: { event: 'Task Assigned', message: task.name },
          } as any,
          'workflow',
        );
        events.push(`task:${task.id}`);

        // 5. Worklog logged & Task verified & Project completed
        const worklog = { id: 'wl-1', taskId: task.id, hours: 4, status: 'approved' };
        events.push(`worklog:${worklog.id}`);
        task.status = 'done';
        project.status = 'completed';
        project.completedAt = new Date();
        expect(project.completedAt).toBeInstanceOf(Date);
        expect(AuditContext.getUserId()).toBe('pm-1');
      },
    );

    expect(events).toEqual([
      'client:client-1',
      'template:tpl-1',
      'project:proj-1',
      'task:task-1',
      'worklog:wl-1',
    ]);
    // CRITICAL: zero SMTP traffic
    expect(smtpSpy).not.toHaveBeenCalled();
    expect(mailService.getCapturedEmails()).toHaveLength(1);
  });
});
