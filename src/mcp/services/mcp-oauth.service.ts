import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { McpOAuthClient } from '../entities/mcp-oauth-client.entity';
import { McpOAuthAuthCode } from '../entities/mcp-oauth-auth-code.entity';
import { McpOAuthToken } from '../entities/mcp-oauth-token.entity';
import { McpCryptoService } from './mcp-crypto.service';
import { MCP_SCOPES, MCP_SUPPORTED_GRANT_TYPES } from '../mcp.constants';

const ACCESS_TOKEN_TTL_SECONDS = 3600; // 1 hour
const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const AUTH_CODE_TTL_SECONDS = 300; // 5 minutes

@Injectable()
export class McpOAuthService {
  constructor(
    @InjectRepository(McpOAuthClient)
    private readonly clientRepo: Repository<McpOAuthClient>,
    @InjectRepository(McpOAuthAuthCode)
    private readonly authCodeRepo: Repository<McpOAuthAuthCode>,
    @InjectRepository(McpOAuthToken)
    private readonly tokenRepo: Repository<McpOAuthToken>,
    private readonly cryptoService: McpCryptoService,
  ) {}

  getAuthorizationServerMetadata(issuer: string) {
    return {
      issuer,
      authorization_endpoint: `${issuer}/mcp/oauth/authorize`,
      token_endpoint: `${issuer}/mcp/oauth/token`,
      revocation_endpoint: `${issuer}/mcp/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: [...MCP_SUPPORTED_GRANT_TYPES],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: [
        'client_secret_post',
        'client_secret_basic',
      ],
      scopes_supported: [...MCP_SCOPES],
    };
  }

  getProtectedResourceMetadata(issuer: string) {
    return {
      resource: `${issuer}/mcp`,
      authorization_servers: [issuer],
      scopes_supported: [...MCP_SCOPES],
      bearer_methods_supported: ['header'],
    };
  }

  private resolveRequestedScopes(
    requested: string | undefined,
    allowedScopes: string[],
  ): string[] {
    if (!requested || !requested.trim()) {
      return [...allowedScopes];
    }
    const scopes = requested
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const invalid = scopes.filter((s) => !allowedScopes.includes(s));
    if (invalid.length > 0) {
      throw new BadRequestException(
        `Requested scope(s) not allowed for client: ${invalid.join(', ')}`,
      );
    }
    return scopes;
  }

  async validateAuthorizeRequest(params: {
    clientId: string;
    redirectUri: string;
    scope?: string;
    codeChallenge?: string;
    codeChallengeMethod?: string;
  }) {
    const client = await this.clientRepo.findOne({
      where: { clientId: params.clientId, isActive: true },
    });
    if (!client) {
      throw new BadRequestException('Unknown or inactive OAuth client');
    }
    if (!client.redirectUris.includes(params.redirectUri)) {
      throw new BadRequestException('Invalid redirect_uri');
    }
    if (
      params.codeChallengeMethod &&
      params.codeChallengeMethod.toUpperCase() !== 'S256'
    ) {
      throw new BadRequestException('Only S256 code_challenge_method is supported');
    }
    const scopes = this.resolveRequestedScopes(
      params.scope,
      client.allowedScopes,
    );
    return { client, scopes };
  }

  async issueAuthorizationCode(params: {
    clientId: string;
    userId: string;
    redirectUri: string;
    scope?: string;
    codeChallenge?: string;
    codeChallengeMethod?: string;
  }): Promise<{ code: string; redirectUri: string; scopes: string[] }> {
    const { client, scopes } = await this.validateAuthorizeRequest(params);
    if (!client.grantTypes.includes('authorization_code')) {
      throw new BadRequestException(
        'Client is not allowed to use authorization_code grant',
      );
    }

    const rawCode = this.cryptoService.generateSecret(32);
    const codeHash = this.cryptoService.hashToken(rawCode);
    const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000);

    await this.authCodeRepo.save(
      this.authCodeRepo.create({
        codeHash,
        clientId: client.clientId,
        userId: params.userId,
        redirectUri: params.redirectUri,
        scopes,
        codeChallenge: params.codeChallenge || null,
        codeChallengeMethod: params.codeChallenge
          ? params.codeChallengeMethod || 'S256'
          : null,
        expiresAt,
        usedAt: null,
      }),
    );

    return { code: rawCode, redirectUri: params.redirectUri, scopes };
  }

  async issueToken(
    body: {
      grant_type: string;
      client_id?: string;
      client_secret?: string;
      code?: string;
      redirect_uri?: string;
      code_verifier?: string;
      refresh_token?: string;
      scope?: string;
    },
    basicAuthHeader?: string,
  ) {
    let clientId = body.client_id;
    let clientSecret = body.client_secret;

    if (basicAuthHeader && basicAuthHeader.toLowerCase().startsWith('basic ')) {
      const decoded = Buffer.from(
        basicAuthHeader.slice(6).trim(),
        'base64',
      ).toString('utf8');
      const idx = decoded.indexOf(':');
      if (idx > 0) {
        clientId = clientId || decodeURIComponent(decoded.slice(0, idx));
        clientSecret = clientSecret || decodeURIComponent(decoded.slice(idx + 1));
      }
    }

    if (!clientId || !clientSecret) {
      throw new UnauthorizedException('client_id and client_secret are required');
    }

    const client = await this.clientRepo.findOne({
      where: { clientId, isActive: true },
    });
    if (
      !client ||
      !this.cryptoService.verifySecret(clientSecret, client.clientSecretHash)
    ) {
      throw new UnauthorizedException('Invalid client credentials');
    }

    if (body.grant_type === 'client_credentials') {
      if (!client.grantTypes.includes('client_credentials')) {
        throw new BadRequestException(
          'Client is not authorized for client_credentials grant',
        );
      }
      const scopes = this.resolveRequestedScopes(
        body.scope,
        client.allowedScopes,
      );
      return this.mintTokenPair(client.clientId, client.createdById, scopes, false);
    }

    if (body.grant_type === 'authorization_code') {
      if (!body.code || !body.redirect_uri) {
        throw new BadRequestException('code and redirect_uri are required');
      }
      const codeHash = this.cryptoService.hashToken(body.code);
      const authCode = await this.authCodeRepo.findOne({ where: { codeHash } });
      if (!authCode || authCode.usedAt || authCode.clientId !== client.clientId) {
        throw new UnauthorizedException('Invalid or already-used authorization code');
      }
      if (new Date(authCode.expiresAt).getTime() < Date.now()) {
        throw new UnauthorizedException('Authorization code has expired');
      }
      if (authCode.redirectUri !== body.redirect_uri) {
        throw new BadRequestException('redirect_uri mismatch');
      }
      if (
        !this.cryptoService.verifyPkce(
          body.code_verifier,
          authCode.codeChallenge,
          authCode.codeChallengeMethod,
        )
      ) {
        throw new UnauthorizedException('Invalid PKCE code_verifier');
      }

      authCode.usedAt = new Date();
      await this.authCodeRepo.save(authCode);

      return this.mintTokenPair(
        client.clientId,
        authCode.userId,
        authCode.scopes,
        true,
      );
    }

    if (body.grant_type === 'refresh_token') {
      if (!body.refresh_token) {
        throw new BadRequestException('refresh_token is required');
      }
      const refreshTokenHash = this.cryptoService.hashToken(body.refresh_token);
      const existing = await this.tokenRepo.findOne({
        where: { refreshTokenHash, clientId: client.clientId },
      });
      if (!existing || existing.revokedAt) {
        throw new UnauthorizedException('Invalid or revoked refresh_token');
      }
      if (
        existing.refreshExpiresAt &&
        new Date(existing.refreshExpiresAt).getTime() < Date.now()
      ) {
        throw new UnauthorizedException('refresh_token has expired');
      }

      existing.revokedAt = new Date();
      await this.tokenRepo.save(existing);

      return this.mintTokenPair(
        client.clientId,
        existing.userId,
        existing.scopes,
        true,
      );
    }

    throw new BadRequestException(`Unsupported grant_type: ${body.grant_type}`);
  }

  private async mintTokenPair(
    clientId: string,
    userId: string | null,
    scopes: string[],
    includeRefresh: boolean,
  ) {
    const accessToken = this.cryptoService.generateSecret(32);
    const refreshToken = includeRefresh
      ? this.cryptoService.generateSecret(32)
      : null;

    const now = Date.now();
    await this.tokenRepo.save(
      this.tokenRepo.create({
        tokenHash: this.cryptoService.hashToken(accessToken),
        refreshTokenHash: refreshToken
          ? this.cryptoService.hashToken(refreshToken)
          : null,
        clientId,
        userId,
        scopes,
        expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
        refreshExpiresAt: refreshToken
          ? new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000)
          : null,
        revokedAt: null,
      }),
    );

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      scope: scopes.join(' '),
      ...(refreshToken ? { refresh_token: refreshToken } : {}),
    };
  }

  async revokeToken(token: string): Promise<void> {
    if (!token) return;
    const hash = this.cryptoService.hashToken(token);
    const record = await this.tokenRepo.findOne({
      where: [{ tokenHash: hash }, { refreshTokenHash: hash }],
    });
    if (record && !record.revokedAt) {
      record.revokedAt = new Date();
      await this.tokenRepo.save(record);
    }
  }
}
