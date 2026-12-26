import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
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
import { McpApiKey } from './entities/mcp-api-key.entity';
import { McpOAuthClient } from './entities/mcp-oauth-client.entity';
import { McpOAuthAuthCode } from './entities/mcp-oauth-auth-code.entity';
import { McpOAuthToken } from './entities/mcp-oauth-token.entity';
import { McpAuditLog } from './entities/mcp-audit-log.entity';
import { McpCryptoService } from './services/mcp-crypto.service';
import { McpAuthService } from './services/mcp-auth.service';
import { McpOAuthService } from './services/mcp-oauth.service';
import { McpToolsService } from './services/mcp-tools.service';
import { McpAdminService } from './services/mcp-admin.service';
import { McpProtocolController } from './mcp-protocol.controller';
import { McpAdminController } from './mcp-admin.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      McpApiKey,
      McpOAuthClient,
      McpOAuthAuthCode,
      McpOAuthToken,
      McpAuditLog,
      Project,
      Task,
      TaskTemplate,
      Customer,
      ClientTimeline,
      Worklog,
      Leave,
      Holiday,
      RoleEntity,
      UserEntity,
      Invoice,
    ]),
  ],
  controllers: [McpProtocolController, McpAdminController],
  providers: [
    McpCryptoService,
    McpAuthService,
    McpOAuthService,
    McpToolsService,
    McpAdminService,
  ],
  exports: [McpAuthService, McpOAuthService, McpToolsService, McpAdminService],
})
export class McpModule {}
