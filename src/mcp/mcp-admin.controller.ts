import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { GetUser } from 'src/common/decorators/get-user.decorator';
import JwtTwoFactorGuard from 'src/common/guard/jwt-two-factor.guard';
import { SuperAdminGuard } from 'src/common/guard/super-admin.guard';
import { UserEntity } from 'src/auth/entity/user.entity';
import { McpAdminService } from './services/mcp-admin.service';
import {
  CreateMcpApiKeyDto,
  CreateMcpOAuthClientDto,
  UpdateMcpApiKeyDto,
  UpdateMcpOAuthClientDto,
} from './dto/mcp.dto';

/**
 * MCP Server Administration Controller.
 * STRICTLY restricted to canonical `superuser` role only (excludes `administrator` and all others).
 */
@ApiTags('mcp-admin')
@ApiBearerAuth()
@UseGuards(JwtTwoFactorGuard, SuperAdminGuard)
@Controller('mcp/admin')
export class McpAdminController {
  constructor(private readonly mcpAdminService: McpAdminService) {}

  private getBaseUrl(req: Request): string {
    if (process.env.BACKEND_URL) {
      return process.env.BACKEND_URL.replace(/\/$/, '');
    }
    const proto =
      (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = req.get('host') || 'localhost:7777';
    return `${proto}://${host}`;
  }

  @Get('status')
  getStatus(@Req() req: Request) {
    return this.mcpAdminService.getStatus(this.getBaseUrl(req));
  }

  @Get('api-keys')
  listApiKeys() {
    return this.mcpAdminService.listApiKeys();
  }

  @Post('api-keys')
  createApiKey(
    @Body() dto: CreateMcpApiKeyDto,
    @GetUser() user: UserEntity,
  ) {
    return this.mcpAdminService.createApiKey(dto, user.id);
  }

  @Patch('api-keys/:id')
  updateApiKey(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMcpApiKeyDto,
  ) {
    return this.mcpAdminService.updateApiKey(id, dto);
  }

  @Delete('api-keys/:id')
  deleteApiKey(@Param('id', ParseUUIDPipe) id: string) {
    return this.mcpAdminService.deleteApiKey(id);
  }

  @Get('oauth-clients')
  listOAuthClients() {
    return this.mcpAdminService.listOAuthClients();
  }

  @Post('oauth-clients')
  createOAuthClient(
    @Body() dto: CreateMcpOAuthClientDto,
    @GetUser() user: UserEntity,
  ) {
    return this.mcpAdminService.createOAuthClient(dto, user.id);
  }

  @Patch('oauth-clients/:id')
  updateOAuthClient(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMcpOAuthClientDto,
  ) {
    return this.mcpAdminService.updateOAuthClient(id, dto);
  }

  @Post('oauth-clients/:id/rotate-secret')
  rotateOAuthClientSecret(@Param('id', ParseUUIDPipe) id: string) {
    return this.mcpAdminService.rotateOAuthClientSecret(id);
  }

  @Delete('oauth-clients/:id')
  deleteOAuthClient(@Param('id', ParseUUIDPipe) id: string) {
    return this.mcpAdminService.deleteOAuthClient(id);
  }

  @Get('audit-logs')
  getAuditLogs(
    @Query('authType') authType?: string,
    @Query('toolName') toolName?: string,
    @Query('status') status?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.mcpAdminService.getAuditLogs({
      authType,
      toolName,
      status,
      page,
      limit,
    });
  }
}
