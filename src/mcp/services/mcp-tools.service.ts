import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { getConnection } from 'typeorm';
import { AuditContext } from 'src/audit-log/audit-context';
import { AuditLogService } from 'src/audit-log/audit-log.service';
import { redactSensitiveFields } from 'src/audit-log/audit-log.config';
import { Project } from 'src/projects/entities/project.entity';
import { Task } from 'src/tasks/entities/task.entity';
import { TaskTemplate } from 'src/task-template/entities/task-template.entity';
import { Customer } from 'src/customers/entities/customer.entity';
import { ClientTimeline } from 'src/customers/entities/client-timeline.entity';
import { Worklog } from 'src/worklog/entities/worklog.entity';
import { Leave } from 'src/leave/entities/leave.entity';
import { Holiday } from 'src/holiday/entities/holiday.entity';
import { RoleEntity } from 'src/role/entities/role.entity';
import { UserEntity } from 'src/auth/entity/user.entity';
import { Invoice } from 'src/billing/entities/invoice.entity';
import { McpApiKey } from '../entities/mcp-api-key.entity';
import { McpOAuthClient } from '../entities/mcp-oauth-client.entity';
import { McpAuditLog } from '../entities/mcp-audit-log.entity';
import { McpAuthenticatedContext } from './mcp-auth.service';
import { McpScope } from '../mcp.constants';

export interface McpToolDefinition {
  name: string;
  description: string;
  requiredScope: McpScope;
  inputSchema: Record<string, any>;
}

export const MCP_TOOL_CATALOG: McpToolDefinition[] = [
  {
    name: 'artha_list_projects',
    description: 'List projects with optional status filter.',
    requiredScope: 'projects:read',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        limit: { type: 'number', default: 25 },
      },
    },
  },
  {
    name: 'artha_get_project',
    description: 'Get details for a single project by UUID.',
    requiredScope: 'projects:read',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'artha_create_project',
    description: 'Create a new project in Artha.',
    requiredScope: 'projects:write',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        status: { type: 'string', default: 'open' },
      },
      required: ['name'],
    },
  },
  {
    name: 'artha_list_tasks',
    description: 'List tasks with optional projectId or status filter.',
    requiredScope: 'tasks:read',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        status: { type: 'string' },
        limit: { type: 'number', default: 50 },
      },
    },
  },
  {
    name: 'artha_create_task',
    description: 'Create a task inside a project.',
    requiredScope: 'tasks:write',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        projectId: { type: 'string' },
        description: { type: 'string' },
        taskType: { type: 'string', default: 'task' },
        priority: { type: 'string', default: 'medium' },
      },
      required: ['name', 'projectId'],
    },
  },
  {
    name: 'artha_update_task_status',
    description: 'Update the status of a task by UUID.',
    requiredScope: 'tasks:write',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        status: { type: 'string' },
      },
      required: ['id', 'status'],
    },
  },
  {
    name: 'artha_list_task_templates',
    description: 'List reusable task templates.',
    requiredScope: 'templates:read',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', default: 50 } },
    },
  },
  {
    name: 'artha_list_clients',
    description: 'List clients/customers in Artha.',
    requiredScope: 'clients:read',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string' },
        limit: { type: 'number', default: 25 },
      },
    },
  },
  {
    name: 'artha_get_client',
    description: 'Get details for a single client by UUID.',
    requiredScope: 'clients:read',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'artha_get_client_history',
    description: 'Get timeline/history records for a client.',
    requiredScope: 'clients:read',
    inputSchema: {
      type: 'object',
      properties: {
        customerId: { type: 'string' },
        limit: { type: 'number', default: 50 },
      },
      required: ['customerId'],
    },
  },
  {
    name: 'artha_list_worklogs',
    description: 'List worklogs with optional projectId or status filter.',
    requiredScope: 'worklogs:read',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        status: { type: 'string' },
        limit: { type: 'number', default: 50 },
      },
    },
  },
  {
    name: 'artha_get_audit_logs',
    description: 'Retrieve redacted MCP and system audit logs for AI self-auditing.',
    requiredScope: 'audit:read',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', default: 50 },
        status: { type: 'string' },
      },
    },
  },
  {
    name: 'artha_system_health',
    description: 'Return Artha backend runtime health, DB status, and MCP summary.',
    requiredScope: 'audit:read',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'artha_get_leave_summary',
    description: 'Return leave request counts grouped by status and recent sanitized leave items.',
    requiredScope: 'leaves:read',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        limit: { type: 'number', default: 25 },
      },
    },
  },
  {
    name: 'artha_list_holidays',
    description: 'List official company holidays ordered by date.',
    requiredScope: 'holidays:read',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', default: 50 },
      },
    },
  },
  {
    name: 'artha_list_roles_and_permissions',
    description: 'List RBAC roles with display names and assigned permission counts.',
    requiredScope: 'rbac:read',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'artha_get_security_posture',
    description: 'Audit Artha security posture: 2FA adoption, active MCP credentials, dry-run mail, audit log & DB safety flags.',
    requiredScope: 'audit:read',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'artha_get_receivables_summary',
    description: 'Return billed, collected, outstanding receivables and overdue counts from Billing Invoices.',
    requiredScope: 'billing:read',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

@Injectable()
export class McpToolsService {
  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(Task)
    private readonly taskRepo: Repository<Task>,
    @InjectRepository(TaskTemplate)
    private readonly templateRepo: Repository<TaskTemplate>,
    @InjectRepository(Customer)
    private readonly customerRepo: Repository<Customer>,
    @InjectRepository(ClientTimeline)
    private readonly timelineRepo: Repository<ClientTimeline>,
    @InjectRepository(Worklog)
    private readonly worklogRepo: Repository<Worklog>,
    @InjectRepository(McpAuditLog)
    private readonly mcpAuditRepo: Repository<McpAuditLog>,
    private readonly auditLogService: AuditLogService,
    @InjectRepository(Leave)
    private readonly leaveRepo?: Repository<Leave>,
    @InjectRepository(Holiday)
    private readonly holidayRepo?: Repository<Holiday>,
    @InjectRepository(RoleEntity)
    private readonly roleRepo?: Repository<RoleEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepo?: Repository<UserEntity>,
    @InjectRepository(McpApiKey)
    private readonly apiKeyRepo?: Repository<McpApiKey>,
    @InjectRepository(McpOAuthClient)
    private readonly oauthClientRepo?: Repository<McpOAuthClient>,
    @InjectRepository(Invoice)
    private readonly invoiceRepo?: Repository<Invoice>,
  ) {}

  getToolCatalog() {
    return MCP_TOOL_CATALOG;
  }

  async handleJsonRpc(
    body: any,
    auth: McpAuthenticatedContext,
    ipAddress?: string,
  ) {
    const id = body?.id ?? null;
    const method = String(body?.method || '');
    const params = body?.params || {};
    const startedAt = Date.now();

    return AuditContext.run(
      {
        userId: auth.userId || auth.actorId,
        userName: `[MCP:${auth.authType}] ${auth.actorName}`,
        ipAddress: ipAddress || null,
        userAgent: 'MCP-JSON-RPC/2.0',
      },
      async () => {
        try {
          if (method === 'initialize') {
            return {
              jsonrpc: '2.0',
              id,
              result: {
                protocolVersion: '2025-03-26',
                serverInfo: {
                  name: 'artha-mcp-server',
                  version: '1.0.0',
                },
                capabilities: {
                  tools: { listChanged: false },
                },
              },
            };
          }

          if (method === 'notifications/initialized') {
            return { jsonrpc: '2.0', id, result: {} };
          }

          if (method === 'ping') {
            return { jsonrpc: '2.0', id, result: {} };
          }

          if (method === 'tools/list') {
            const tools = MCP_TOOL_CATALOG.filter((t) =>
              auth.scopes.includes(t.requiredScope),
            ).map(({ name, description, inputSchema }) => ({
              name,
              description,
              inputSchema,
            }));
            await this.recordAudit(
              auth,
              method,
              null,
              params,
              'success',
              null,
              Date.now() - startedAt,
              ipAddress,
            );
            return { jsonrpc: '2.0', id, result: { tools } };
          }

          if (method === 'tools/call') {
            const toolName = String(params?.name || '');
            const toolArgs = params?.arguments || {};
            const toolDef = MCP_TOOL_CATALOG.find((t) => t.name === toolName);
            if (!toolDef) {
              await this.recordAudit(
                auth,
                method,
                toolName,
                toolArgs,
                'error',
                `Unknown tool: ${toolName}`,
                Date.now() - startedAt,
                ipAddress,
              );
              return {
                jsonrpc: '2.0',
                id,
                error: { code: -32601, message: `Unknown tool: ${toolName}` },
              };
            }

            if (!auth.scopes.includes(toolDef.requiredScope)) {
              const msg = `Missing required scope: ${toolDef.requiredScope}`;
              await this.recordAudit(
                auth,
                method,
                toolName,
                toolArgs,
                'denied',
                msg,
                Date.now() - startedAt,
                ipAddress,
              );
              throw new ForbiddenException(msg);
            }

            const output = await this.executeTool(toolName, toolArgs);
            await this.recordAudit(
              auth,
              method,
              toolName,
              toolArgs,
              'success',
              null,
              Date.now() - startedAt,
              ipAddress,
            );

            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify(output, null, 2),
                  },
                ],
                structuredContent: output,
              },
            };
          }

          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Method not found: ${method}` },
          };
        } catch (err: any) {
          if (err instanceof ForbiddenException) {
            return {
              jsonrpc: '2.0',
              id,
              error: { code: -32003, message: err.message },
            };
          }
          await this.recordAudit(
            auth,
            method,
            params?.name || null,
            params?.arguments || params,
            'error',
            err?.message || String(err),
            Date.now() - startedAt,
            ipAddress,
          );
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32603,
              message: err?.message || 'Internal MCP tool error',
            },
          };
        }
      },
    );
  }

  private async executeTool(name: string, args: Record<string, any>) {
    const take = Math.min(Math.max(Number(args?.limit) || 25, 1), 100);

    switch (name) {
      case 'artha_list_projects': {
        const where: any = {};
        if (args?.status) where.status = args.status;
        return this.projectRepo.find({
          where,
          take,
          order: { createdAt: 'DESC' } as any,
        });
      }

      case 'artha_get_project':
        return this.projectRepo.findOne({ where: { id: args.id } });

      case 'artha_create_project': {
        const project = this.projectRepo.create({
          name: args.name,
          description: args.description || '',
          status: args.status || 'open',
        } as any);
        return this.projectRepo.save(project);
      }

      case 'artha_list_tasks': {
        const qb = this.taskRepo.createQueryBuilder('task').take(take);
        if (args?.projectId) {
          qb.andWhere('task.projectId = :projectId', {
            projectId: args.projectId,
          });
        }
        if (args?.status) {
          qb.andWhere('task.status = :status', { status: args.status });
        }
        return qb.getMany();
      }

      case 'artha_create_task': {
        const task = this.taskRepo.create({
          name: args.name,
          description: args.description || '',
          taskType: args.taskType || 'task',
          priority: args.priority || 'medium',
          status: 'open',
          project: { id: args.projectId },
        } as any);
        return this.taskRepo.save(task);
      }

      case 'artha_update_task_status': {
        const task = await this.taskRepo.findOne({ where: { id: args.id } });
        if (!task) {
          throw new Error(`Task ${args.id} not found`);
        }
        task.status = args.status;
        return this.taskRepo.save(task);
      }

      case 'artha_list_task_templates':
        return this.templateRepo.find({ take });

      case 'artha_list_clients': {
        const qb = this.customerRepo.createQueryBuilder('c').take(take);
        if (args?.search) {
          qb.where('LOWER(c.name) LIKE :q', {
            q: `%${String(args.search).toLowerCase()}%`,
          });
        }
        return qb.getMany();
      }

      case 'artha_get_client':
        return this.customerRepo.findOne({ where: { id: args.id } });

      case 'artha_get_client_history':
        return this.timelineRepo.find({
          where: { customer: { id: args.customerId } } as any,
          take,
          order: { createdAt: 'DESC' } as any,
        });

      case 'artha_list_worklogs': {
        const qb = this.worklogRepo.createQueryBuilder('w').take(take);
        if (args?.projectId) {
          qb.andWhere('w.projectId = :projectId', { projectId: args.projectId });
        }
        if (args?.status) {
          qb.andWhere('w.status = :status', { status: args.status });
        }
        return qb.getMany();
      }

      case 'artha_get_audit_logs': {
        const where: any = {};
        if (args?.status) where.status = args.status;
        const mcpLogs = await this.mcpAuditRepo.find({
          where,
          take,
          order: { createdAt: 'DESC' },
        });
        return {
          mcpAuditLogs: mcpLogs.map((l) => ({
            ...l,
            arguments: redactSensitiveFields(l.arguments),
          })),
        };
      }

      case 'artha_system_health': {
        let dbConnected = false;
        try {
          dbConnected = getConnection().isConnected;
        } catch {
          dbConnected = false;
        }
        return {
          status: 'ok',
          nodeVersion: process.version,
          uptimeSeconds: Math.round(process.uptime()),
          dbConnected,
          mailDryRun:
            process.env.MAIL_DRY_RUN === 'true' ||
            process.env.NODE_ENV === 'test',
          timestamp: new Date().toISOString(),
        };
      }

      case 'artha_get_leave_summary': {
        if (!this.leaveRepo) return { counts: {}, recent: [] };
        const where: any = {};
        if (args?.status) where.status = args.status;
        const all = await this.leaveRepo.find({
          where,
          take,
          order: { createdAt: 'DESC' } as any,
        });
        const counts: Record<string, number> = {};
        for (const item of all as any[]) {
          const st = String(item.status || 'unknown');
          counts[st] = (counts[st] || 0) + 1;
        }
        return {
          total: all.length,
          counts,
          recent: (all as any[]).map((l) => ({
            id: l.id,
            status: l.status,
            type: l.type,
            startDate: l.startDate,
            endDate: l.endDate,
            reason: l.reason,
          })),
        };
      }

      case 'artha_list_holidays': {
        if (!this.holidayRepo) return [];
        return this.holidayRepo.find({
          take,
          order: { date: 'ASC' } as any,
        });
      }

      case 'artha_list_roles_and_permissions': {
        if (!this.roleRepo) return [];
        const roles = await this.roleRepo.find({
          relations: ['permission'],
          order: { name: 'ASC' } as any,
        });
        return (roles as any[]).map((r) => ({
          id: r.id,
          name: r.name,
          displayName: r.displayName,
          description: r.description,
          permissionCount: Array.isArray(r.permission) ? r.permission.length : 0,
        }));
      }

      case 'artha_get_security_posture': {
        const [totalUsers, twoFaUsers, activeApiKeys, activeOAuthClients] =
          await Promise.all([
            this.userRepo ? this.userRepo.count({ where: { status: 'active' } as any }) : Promise.resolve(0),
            this.userRepo ? this.userRepo.count({ where: { status: 'active', isTwoFAEnabled: true } as any }) : Promise.resolve(0),
            this.apiKeyRepo ? this.apiKeyRepo.count({ where: { isActive: true } as any }) : Promise.resolve(0),
            this.oauthClientRepo ? this.oauthClientRepo.count({ where: { isActive: true } as any }) : Promise.resolve(0),
          ]);
        return {
          activeUsers: totalUsers,
          twoFactorEnabledUsers: twoFaUsers,
          twoFactorAdoptionPercent:
            totalUsers > 0 ? Math.round((twoFaUsers / totalUsers) * 100) : 0,
          activeMcpApiKeys: activeApiKeys,
          activeMcpOAuthClients: activeOAuthClients,
          mailDryRun:
            process.env.MAIL_DRY_RUN === 'true' ||
            process.env.NODE_ENV === 'test',
          auditLogEnabled:
            process.env.AUDIT_LOG_ENABLED === 'true' ||
            process.env.AUDIT_LOG_ENABLED === '1',
          swaggerDisabledInProd:
            process.env.NODE_ENV === 'production'
              ? process.env.ENABLE_SWAGGER !== 'true'
              : true,
          timestamp: new Date().toISOString(),
        };
      }

      case 'artha_get_receivables_summary': {
        if (!this.invoiceRepo) {
          return { totalBilled: 0, totalCollected: 0, totalOutstanding: 0, overdueCount: 0 };
        }
        const rows = await this.invoiceRepo.find();
        const today = new Date().toISOString().slice(0, 10);
        let totalBilled = 0;
        let totalCollected = 0;
        let totalOutstanding = 0;
        let overdueCount = 0;
        for (const inv of rows as any[]) {
          if (inv.status === 'cancelled' || inv.status === 'draft') continue;
          const grand = Number(inv.grandTotal || 0);
          const paid = Number(inv.paidAmount || 0);
          const due = Math.max(grand - paid, 0);
          totalBilled += grand;
          totalCollected += paid;
          totalOutstanding += due;
          if (due > 0 && inv.dueDate && String(inv.dueDate) < today) {
            overdueCount += 1;
          }
        }
        return {
          invoiceCount: rows.length,
          totalBilled: Math.round(totalBilled * 100) / 100,
          totalCollected: Math.round(totalCollected * 100) / 100,
          totalOutstanding: Math.round(totalOutstanding * 100) / 100,
          overdueCount,
        };
      }

      default:
        throw new Error(`Unhandled tool: ${name}`);
    }
  }

  private async recordAudit(
    auth: McpAuthenticatedContext,
    method: string,
    toolName: string | null,
    args: any,
    status: 'success' | 'error' | 'denied',
    errorMessage: string | null,
    durationMs: number,
    ipAddress?: string,
  ) {
    const safeArgs =
      args && typeof args === 'object' ? redactSensitiveFields(args) : null;
    try {
      await this.mcpAuditRepo.save(
        this.mcpAuditRepo.create({
          authType: auth.authType,
          actorId: auth.actorId,
          actorName: auth.actorName,
          userId: auth.userId,
          method,
          toolName,
          arguments: safeArgs,
          status,
          errorMessage,
          durationMs,
          ipAddress: ipAddress || null,
        }),
      );
    } catch {
      // Never break MCP call if audit persistence fails
    }

    try {
      await this.auditLogService.logAccess({
        userId: auth.userId || auth.actorId,
        userName: `[MCP:${auth.authType}] ${auth.actorName}`,
        ipAddress: ipAddress || 'mcp',
        userAgent: 'MCP-JSON-RPC/2.0',
        method: 'MCP',
        endpoint: toolName ? `/mcp/${method}/${toolName}` : `/mcp/${method}`,
        action: `MCP ${method}${toolName ? `: ${toolName}` : ''}`,
        statusCode: status === 'success' ? 200 : status === 'denied' ? 403 : 500,
        durationMs,
        requestPayload: safeArgs || undefined,
      } as any);
    } catch {
      // Best-effort secondary log into global access_log
    }
  }
}
