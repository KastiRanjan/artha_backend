import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Request } from 'express';
import { McpApiKey } from '../entities/mcp-api-key.entity';
import { McpOAuthToken } from '../entities/mcp-oauth-token.entity';
import { McpOAuthClient } from '../entities/mcp-oauth-client.entity';
import { McpCryptoService } from './mcp-crypto.service';

export interface McpAuthenticatedContext {
  authType: 'api_key' | 'oauth';
  actorId: string;
  actorName: string;
  userId: string | null;
  scopes: string[];
}

@Injectable()
export class McpAuthService {
  constructor(
    @InjectRepository(McpApiKey)
    private readonly apiKeyRepo: Repository<McpApiKey>,
    @InjectRepository(McpOAuthToken)
    private readonly oauthTokenRepo: Repository<McpOAuthToken>,
    @InjectRepository(McpOAuthClient)
    private readonly oauthClientRepo: Repository<McpOAuthClient>,
    private readonly cryptoService: McpCryptoService,
  ) {}

  async authenticateRequest(req: Request): Promise<McpAuthenticatedContext> {
    const headerApiKey = String(req.headers['x-mcp-api-key'] || '').trim();
    const headerApiSecret = String(req.headers['x-mcp-api-secret'] || '').trim();
    const authHeader = String(req.headers['authorization'] || '').trim();

    if (headerApiKey && headerApiSecret) {
      return this.verifyApiKey(headerApiKey, headerApiSecret);
    }

    if (authHeader.toLowerCase().startsWith('bearer ')) {
      const token = authHeader.slice(7).trim();
      if (!token) {
        throw new UnauthorizedException('Empty bearer token');
      }
      if (token.includes(':')) {
        const sepIdx = token.indexOf(':');
        const keyId = token.slice(0, sepIdx);
        const secret = token.slice(sepIdx + 1);
        return this.verifyApiKey(keyId, secret);
      }
      return this.verifyOAuthToken(token);
    }

    throw new UnauthorizedException(
      'Missing MCP credentials. Provide X-MCP-API-Key/X-MCP-API-Secret or Authorization: Bearer <token>.',
    );
  }

  async verifyApiKey(
    keyId: string,
    secret: string,
  ): Promise<McpAuthenticatedContext> {
    const record = await this.apiKeyRepo.findOne({ where: { keyId } });
    if (!record || !record.isActive) {
      throw new UnauthorizedException('Invalid or revoked MCP API key');
    }
    if (record.expiresAt && new Date(record.expiresAt).getTime() < Date.now()) {
      throw new UnauthorizedException('MCP API key has expired');
    }
    if (!this.cryptoService.verifySecret(secret, record.secretHash)) {
      throw new UnauthorizedException('Invalid MCP API secret');
    }

    record.lastUsedAt = new Date();
    await this.apiKeyRepo.save(record).catch(() => undefined);

    return {
      authType: 'api_key',
      actorId: record.keyId,
      actorName: record.name,
      userId: record.createdById,
      scopes: Array.isArray(record.scopes) ? record.scopes : [],
    };
  }

  async verifyOAuthToken(accessToken: string): Promise<McpAuthenticatedContext> {
    const tokenHash = this.cryptoService.hashToken(accessToken);
    const token = await this.oauthTokenRepo.findOne({ where: { tokenHash } });
    if (!token || token.revokedAt) {
      throw new UnauthorizedException('Invalid or revoked OAuth access token');
    }
    if (new Date(token.expiresAt).getTime() < Date.now()) {
      throw new UnauthorizedException('OAuth access token has expired');
    }
    const client = await this.oauthClientRepo.findOne({
      where: { clientId: token.clientId },
    });
    if (!client || !client.isActive) {
      throw new UnauthorizedException('OAuth client is inactive or revoked');
    }

    return {
      authType: 'oauth',
      actorId: client.clientId,
      actorName: client.name,
      userId: token.userId,
      scopes: Array.isArray(token.scopes) ? token.scopes : [],
    };
  }
}
