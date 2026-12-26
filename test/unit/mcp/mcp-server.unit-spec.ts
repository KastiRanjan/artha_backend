import * as crypto from 'crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { McpCryptoService } from '../../../src/mcp/services/mcp-crypto.service';
import { McpAuthService } from '../../../src/mcp/services/mcp-auth.service';
import { McpOAuthService } from '../../../src/mcp/services/mcp-oauth.service';
import { McpToolsService } from '../../../src/mcp/services/mcp-tools.service';

function makeInMemoryRepo<T extends { id?: string }>() {
  const rows: T[] = [];
  let seq = 1;
  return {
    rows,
    create: (data: any) => ({ ...data }),
    save: async (entity: any) => {
      if (!entity.id) {
        entity.id = `id-${seq++}`;
        rows.push(entity);
      } else {
        const idx = rows.findIndex((r) => r.id === entity.id);
        if (idx >= 0) rows[idx] = entity;
        else rows.push(entity);
      }
      return entity;
    },
    findOne: async (opts: any) => {
      const match = (r: any, w: any) =>
        Object.entries(w || {}).every(([k, v]) => r[k] === v);
      if (Array.isArray(opts?.where)) {
        return rows.find((r) => opts.where.some((w: any) => match(r, w))) || null;
      }
      return rows.find((r) => match(r, opts?.where)) || null;
    },
    find: async (opts: any) => {
      if (!opts?.where) return [...rows];
      return rows.filter((r: any) =>
        Object.entries(opts.where).every(([k, v]) => r[k] === v),
      );
    },
    count: async () => rows.length,
    remove: async (entity: any) => {
      const idx = rows.findIndex((r) => r.id === entity.id);
      if (idx >= 0) rows.splice(idx, 1);
    },
    createQueryBuilder: () => {
      const qb: any = {
        where: () => qb,
        andWhere: () => qb,
        take: () => qb,
        getMany: async () => [...rows],
      };
      return qb;
    },
  };
}

describe('MCP Server (API Key/Secret, OAuth 2.1 PKCE, Scope Enforcement, AI Self-Audit)', () => {
  const cryptoService = new McpCryptoService();

  it('authenticates valid API key + secret, rejects bad secret and revoked key', async () => {
    const apiKeyRepo = makeInMemoryRepo<any>();
    const tokenRepo = makeInMemoryRepo<any>();
    const clientRepo = makeInMemoryRepo<any>();
    const authService = new McpAuthService(
      apiKeyRepo as any,
      tokenRepo as any,
      clientRepo as any,
      cryptoService,
    );

    const keyId = cryptoService.generateApiKeyId();
    const secret = cryptoService.generateSecret();
    const saved = await apiKeyRepo.save({
      name: 'Audit Bot',
      keyId,
      secretHash: cryptoService.hashSecret(secret),
      scopes: ['projects:read', 'audit:read'],
      isActive: true,
      createdById: 'super-1',
    });

    const ctx = await authService.authenticateRequest({
      headers: {
        'x-mcp-api-key': keyId,
        'x-mcp-api-secret': secret,
      },
    } as any);
    expect(ctx.authType).toBe('api_key');
    expect(ctx.actorId).toBe(keyId);
    expect(ctx.scopes).toEqual(['projects:read', 'audit:read']);

    await expect(
      authService.authenticateRequest({
        headers: { authorization: `Bearer ${keyId}:wrong-secret` },
      } as any),
    ).rejects.toThrow(UnauthorizedException);

    saved.isActive = false;
    await apiKeyRepo.save(saved);
    await expect(authService.verifyApiKey(keyId, secret)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('supports OAuth 2.1 client_credentials, PKCE S256 authorization_code, refresh_token, and revoke', async () => {
    const clientRepo = makeInMemoryRepo<any>();
    const authCodeRepo = makeInMemoryRepo<any>();
    const tokenRepo = makeInMemoryRepo<any>();
    const oauthService = new McpOAuthService(
      clientRepo as any,
      authCodeRepo as any,
      tokenRepo as any,
      cryptoService,
    );

    const clientId = cryptoService.generateOAuthClientId();
    const clientSecret = cryptoService.generateSecret();
    await clientRepo.save({
      name: 'External AI Client',
      clientId,
      clientSecretHash: cryptoService.hashSecret(clientSecret),
      redirectUris: ['http://localhost:3000/callback'],
      allowedScopes: ['projects:read', 'tasks:read', 'audit:read'],
      grantTypes: ['authorization_code', 'client_credentials', 'refresh_token'],
      isActive: true,
      createdById: 'super-1',
    });

    // 1. client_credentials grant
    const ccToken = await oauthService.issueToken({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
      scope: 'projects:read audit:read',
    });
    expect(ccToken.access_token).toBeTruthy();
    expect(ccToken.token_type).toBe('Bearer');

    // 2. authorization_code grant with PKCE S256
    const verifier = cryptoService.generateSecret(32);
    const challenge = crypto
      .createHash('sha256')
      .update(verifier)
      .digest('base64url');
    const authCode = await oauthService.issueAuthorizationCode({
      clientId,
      userId: 'super-1',
      redirectUri: 'http://localhost:3000/callback',
      scope: 'projects:read tasks:read',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
    });

    // Wrong verifier rejected
    await expect(
      oauthService.issueToken({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code: authCode.code,
        redirect_uri: 'http://localhost:3000/callback',
        code_verifier: 'wrong-verifier',
      }),
    ).rejects.toThrow(UnauthorizedException);

    // Valid verifier succeeds and returns refresh_token
    const acToken = await oauthService.issueToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      code: authCode.code,
      redirect_uri: 'http://localhost:3000/callback',
      code_verifier: verifier,
    });
    expect(acToken.access_token).toBeTruthy();
    expect(acToken.refresh_token).toBeTruthy();

    // 3. refresh_token rotation
    const refreshed = await oauthService.issueToken({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: acToken.refresh_token,
    });
    expect(refreshed.access_token).toBeTruthy();
    expect(refreshed.access_token).not.toBe(acToken.access_token);

    // 4. revoke
    await oauthService.revokeToken(refreshed.access_token);
    const authService = new McpAuthService(
      makeInMemoryRepo<any>() as any,
      tokenRepo as any,
      clientRepo as any,
      cryptoService,
    );
    await expect(
      authService.verifyOAuthToken(refreshed.access_token),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('enforces tool scopes, redacts MCP audit logs, and supports AI self-audit tools', async () => {
    const projectRepo = makeInMemoryRepo<any>();
    await projectRepo.save({ name: 'Statutory Audit FY82', status: 'open' });
    const mcpAuditRepo = makeInMemoryRepo<any>();
    const auditLogService = { logAccess: jest.fn().mockResolvedValue(undefined) };

    const toolsService = new McpToolsService(
      projectRepo as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      mcpAuditRepo as any,
      auditLogService as any,
    );

    const readOnlyAuth = {
      authType: 'api_key' as const,
      actorId: 'artha_mcp_1',
      actorName: 'Read Only Auditor',
      userId: 'super-1',
      scopes: ['projects:read', 'audit:read'],
    };

    // initialize
    const initRes: any = await toolsService.handleJsonRpc(
      { jsonrpc: '2.0', id: 1, method: 'initialize' },
      readOnlyAuth,
    );
    expect(initRes.result.serverInfo.name).toBe('artha-mcp-server');

    // tools/list only returns scoped tools
    const listRes: any = await toolsService.handleJsonRpc(
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      readOnlyAuth,
    );
    const toolNames = listRes.result.tools.map((t: any) => t.name);
    expect(toolNames).toContain('artha_list_projects');
    expect(toolNames).toContain('artha_get_audit_logs');
    expect(toolNames).not.toContain('artha_create_project');

    // Allowed tool call succeeds
    const projRes: any = await toolsService.handleJsonRpc(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'artha_list_projects', arguments: {} },
      },
      readOnlyAuth,
    );
    expect(projRes.result.structuredContent).toHaveLength(1);

    // Out-of-scope tool call is denied and logged with redacted args
    const deniedRes: any = await toolsService.handleJsonRpc(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'artha_create_project',
          arguments: { name: 'Unauthorized Project', apiSecret: 'top-secret' },
        },
      },
      readOnlyAuth,
    );
    expect(deniedRes.error.code).toBe(-32003);
    const deniedLog = mcpAuditRepo.rows.find((r: any) => r.status === 'denied');
    expect(deniedLog).toBeTruthy();
    expect(deniedLog.arguments.apiSecret).toBe('[REDACTED]');

    // AI self-audit health tool succeeds
    const healthRes: any = await toolsService.handleJsonRpc(
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'artha_system_health', arguments: {} },
      },
      readOnlyAuth,
    );
    expect(healthRes.result.structuredContent.status).toBe('ok');

    // AI security posture tool succeeds under audit:read
    const postureRes: any = await toolsService.handleJsonRpc(
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'artha_get_security_posture', arguments: {} },
      },
      readOnlyAuth,
    );
    expect(postureRes.result.structuredContent).toHaveProperty('twoFactorAdoptionPercent');
    expect(postureRes.result.structuredContent).toHaveProperty('mailDryRun');
  });

  it('supports leave summary, holidays, and RBAC MCP tools with proper scoping', async () => {
    const leaveRepo = makeInMemoryRepo<any>();
    await leaveRepo.save({ status: 'pending', type: 'Annual', startDate: '2026-12-28', endDate: '2026-12-29', reason: 'Travel' });
    await leaveRepo.save({ status: 'approved', type: 'Sick', startDate: '2026-12-20', endDate: '2026-12-20', reason: 'Rest' });

    const holidayRepo = makeInMemoryRepo<any>();
    await holidayRepo.save({ title: 'Dashain', date: '2026-10-15', type: 'festival' });

    const roleRepo = makeInMemoryRepo<any>();
    await roleRepo.save({ name: 'superuser', displayName: 'Super User', description: 'All', permission: [{ id: 'p1' }, { id: 'p2' }] });

    const toolsService = new McpToolsService(
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      { logAccess: jest.fn().mockResolvedValue(undefined) } as any,
      leaveRepo as any,
      holidayRepo as any,
      roleRepo as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
      makeInMemoryRepo<any>() as any,
    );

    const auth = {
      authType: 'api_key' as const,
      actorId: 'artha_mcp_2',
      actorName: 'Ops Auditor',
      userId: 'super-1',
      scopes: ['leaves:read', 'holidays:read', 'rbac:read'],
    };

    const leaveRes: any = await toolsService.handleJsonRpc(
      { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'artha_get_leave_summary', arguments: {} } },
      auth,
    );
    expect(leaveRes.result.structuredContent.total).toBe(2);
    expect(leaveRes.result.structuredContent.counts.pending).toBe(1);

    const holRes: any = await toolsService.handleJsonRpc(
      { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'artha_list_holidays', arguments: {} } },
      auth,
    );
    expect(holRes.result.structuredContent).toHaveLength(1);
    expect(holRes.result.structuredContent[0].title).toBe('Dashain');

    const roleRes: any = await toolsService.handleJsonRpc(
      { jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'artha_list_roles_and_permissions', arguments: {} } },
      auth,
    );
    expect(roleRes.result.structuredContent[0].permissionCount).toBe(2);
  });
});
