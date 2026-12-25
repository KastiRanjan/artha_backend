import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from 'src/common/decorators/public.decorator';
import { GetUser } from 'src/common/decorators/get-user.decorator';
import JwtTwoFactorGuard from 'src/common/guard/jwt-two-factor.guard';
import { SuperAdminGuard } from 'src/common/guard/super-admin.guard';
import { UserEntity } from 'src/auth/entity/user.entity';
import { McpAuthService } from './services/mcp-auth.service';
import { McpOAuthService } from './services/mcp-oauth.service';
import { McpToolsService } from './services/mcp-tools.service';

@ApiTags('mcp-protocol')
@Controller()
export class McpProtocolController {
  constructor(
    private readonly mcpAuthService: McpAuthService,
    private readonly mcpOAuthService: McpOAuthService,
    private readonly mcpToolsService: McpToolsService,
  ) {}

  private getIssuer(req: Request): string {
    if (process.env.BACKEND_URL) {
      return process.env.BACKEND_URL.replace(/\/$/, '');
    }
    const proto =
      (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = req.get('host') || 'localhost:7777';
    return `${proto}://${host}`;
  }

  /**
   * Streamable HTTP MCP JSON-RPC 2.0 endpoint.
   * Accepts either API Key + Secret or OAuth 2.1 Bearer token.
   */
  @Public()
  @Post('mcp')
  @HttpCode(HttpStatus.OK)
  async handleMcp(@Req() req: Request, @Body() body: any) {
    const auth = await this.mcpAuthService.authenticateRequest(req);
    const ip =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip;
    return this.mcpToolsService.handleJsonRpc(body, auth, ip);
  }

  /**
   * RFC 9728 Protected Resource Metadata
   */
  @Public()
  @Get('.well-known/oauth-protected-resource')
  getProtectedResourceMetadata(@Req() req: Request) {
    return this.mcpOAuthService.getProtectedResourceMetadata(
      this.getIssuer(req),
    );
  }

  /**
   * RFC 8414 Authorization Server Metadata
   */
  @Public()
  @Get('.well-known/oauth-authorization-server')
  getAuthorizationServerMetadata(@Req() req: Request) {
    return this.mcpOAuthService.getAuthorizationServerMetadata(
      this.getIssuer(req),
    );
  }

  /**
   * OAuth 2.1 Authorization Request inspection (superuser only)
   */
  @UseGuards(JwtTwoFactorGuard, SuperAdminGuard)
  @Get('mcp/oauth/authorize')
  async inspectAuthorizeRequest(
    @Query('client_id') clientId: string,
    @Query('redirect_uri') redirectUri: string,
    @Query('scope') scope?: string,
    @Query('code_challenge') codeChallenge?: string,
    @Query('code_challenge_method') codeChallengeMethod?: string,
    @Query('state') state?: string,
  ) {
    const { client, scopes } = await this.mcpOAuthService.validateAuthorizeRequest(
      {
        clientId,
        redirectUri,
        scope,
        codeChallenge,
        codeChallengeMethod,
      },
    );
    return {
      client: {
        clientId: client.clientId,
        name: client.name,
        description: client.description,
      },
      redirectUri,
      scopes,
      state: state || null,
      codeChallengePresent: Boolean(codeChallenge),
    };
  }

  /**
   * OAuth 2.1 Authorization Code approval (superuser only)
   */
  @UseGuards(JwtTwoFactorGuard, SuperAdminGuard)
  @Post('mcp/oauth/authorize/approve')
  async approveAuthorizeRequest(
    @GetUser() user: UserEntity,
    @Body()
    body: {
      client_id: string;
      redirect_uri: string;
      scope?: string;
      code_challenge?: string;
      code_challenge_method?: string;
      state?: string;
    },
  ) {
    const result = await this.mcpOAuthService.issueAuthorizationCode({
      clientId: body.client_id,
      userId: user.id,
      redirectUri: body.redirect_uri,
      scope: body.scope,
      codeChallenge: body.code_challenge,
      codeChallengeMethod: body.code_challenge_method,
    });
    return {
      code: result.code,
      redirect_uri: result.redirectUri,
      scope: result.scopes.join(' '),
      state: body.state || null,
    };
  }

  /**
   * OAuth 2.1 Token Endpoint
   */
  @Public()
  @Post('mcp/oauth/token')
  @HttpCode(HttpStatus.OK)
  async token(@Req() req: Request, @Body() body: any) {
    const basicAuth = req.headers['authorization'];
    return this.mcpOAuthService.issueToken(body || {}, basicAuth);
  }

  /**
   * OAuth 2.1 Revocation Endpoint
   */
  @Public()
  @Post('mcp/oauth/revoke')
  @HttpCode(HttpStatus.OK)
  async revoke(@Body() body: { token?: string }) {
    await this.mcpOAuthService.revokeToken(body?.token || '');
    return { revoked: true };
  }
}
