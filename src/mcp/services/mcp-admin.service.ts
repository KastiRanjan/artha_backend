import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { McpApiKey } from '../entities/mcp-api-key.entity';
import { McpOAuthClient } from '../entities/mcp-oauth-client.entity';
import { McpOAuthToken } from '../entities/mcp-oauth-token.entity';
import { McpAuditLog } from '../entities/mcp-audit-log.entity';
import { McpCryptoService } from './mcp-crypto.service';
import {
  CreateMcpApiKeyDto,
  CreateMcpOAuthClientDto,
  UpdateMcpApiKeyDto,
  UpdateMcpOAuthClientDto,
} from '../dto/mcp.dto';
import {
  MCP_SCOPE_CATALOG,
  MCP_SUPPORTED_GRANT_TYPES,
} from '../mcp.constants';
import { MCP_TOOL_CATALOG } from './mcp-tools.service';

@Injectable()
export class McpAdminService {
  constructor(
    @InjectRepository(McpApiKey)
    private readonly apiKeyRepo: Repository<McpApiKey>,
    @InjectRepository(McpOAuthClient)
    private readonly oauthClientRepo: Repository<McpOAuthClient>,
    @InjectRepository(McpOAuthToken)
    private readonly oauthTokenRepo: Repository<McpOAuthToken>,
    @InjectRepository(McpAuditLog)
    private readonly auditRepo: Repository<McpAuditLog>,
    private readonly cryptoService: McpCryptoService,
  ) {}

  async getStatus(baseUrl: string) {
    const [apiKeyCount, activeApiKeyCount, oauthClientCount, auditCount] =
      await Promise.all([
        this.apiKeyRepo.count(),
        this.apiKeyRepo.count({ where: { isActive: true } }),
        this.oauthClientRepo.count(),
        this.auditRepo.count(),
      ]);

    return {
      enabled: true,
      serverName: 'artha-mcp-server',
      version: '1.0.0',
      protocolVersion: '2025-03-26',
      mcpEndpoint: `${baseUrl}/mcp`,
      oauthDiscoveryUrl: `${baseUrl}/.well-known/oauth-authorization-server`,
      protectedResourceUrl: `${baseUrl}/.well-known/oauth-protected-resource`,
      stats: {
        apiKeyCount,
        activeApiKeyCount,
        oauthClientCount,
        auditCount,
      },
      scopes: MCP_SCOPE_CATALOG,
      grantTypes: [...MCP_SUPPORTED_GRANT_TYPES],
      tools: MCP_TOOL_CATALOG,
    };
  }

  private sanitizeApiKey(record: McpApiKey) {
    const { secretHash, ...safe } = record;
    return safe;
  }

  private sanitizeOAuthClient(record: McpOAuthClient) {
    const { clientSecretHash, ...safe } = record;
    return safe;
  }

  async listApiKeys() {
    const keys = await this.apiKeyRepo.find({ order: { createdAt: 'DESC' } });
    return keys.map((k) => this.sanitizeApiKey(k));
  }

  async createApiKey(dto: CreateMcpApiKeyDto, createdById: string) {
    const keyId = this.cryptoService.generateApiKeyId();
    const rawSecret = this.cryptoService.generateSecret(32);
    const entity = this.apiKeyRepo.create({
      name: dto.name,
      description: dto.description || null,
      keyPrefix: keyId.slice(0, 14),
      keyId,
      secretHash: this.cryptoService.hashSecret(rawSecret),
      scopes: dto.scopes,
      isActive: true,
      expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
      lastUsedAt: null,
      createdById,
    });
    const saved = await this.apiKeyRepo.save(entity);
    return {
      apiKey: this.sanitizeApiKey(saved),
      credentials: {
        keyId,
        secret: rawSecret,
        bearerToken: `${keyId}:${rawSecret}`,
      },
    };
  }

  async updateApiKey(id: string, dto: UpdateMcpApiKeyDto) {
    const record = await this.apiKeyRepo.findOne({ where: { id } });
    if (!record) {
      throw new NotFoundException('MCP API key not found');
    }
    if (dto.name !== undefined) record.name = dto.name;
    if (dto.description !== undefined) record.description = dto.description;
    if (dto.scopes !== undefined) record.scopes = dto.scopes;
    if (dto.isActive !== undefined) record.isActive = dto.isActive;
    if (dto.expiresAt !== undefined) {
      record.expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    }
    const saved = await this.apiKeyRepo.save(record);
    return this.sanitizeApiKey(saved);
  }

  async deleteApiKey(id: string) {
    const record = await this.apiKeyRepo.findOne({ where: { id } });
    if (!record) {
      throw new NotFoundException('MCP API key not found');
    }
    await this.apiKeyRepo.remove(record);
    return { deleted: true, id };
  }

  async listOAuthClients() {
    const clients = await this.oauthClientRepo.find({
      order: { createdAt: 'DESC' },
    });
    return clients.map((c) => this.sanitizeOAuthClient(c));
  }

  async createOAuthClient(dto: CreateMcpOAuthClientDto, createdById: string) {
    const clientId = this.cryptoService.generateOAuthClientId();
    const rawSecret = this.cryptoService.generateSecret(32);
    const entity = this.oauthClientRepo.create({
      name: dto.name,
      description: dto.description || null,
      clientId,
      clientSecretHash: this.cryptoService.hashSecret(rawSecret),
      redirectUris: dto.redirectUris,
      allowedScopes: dto.allowedScopes,
      grantTypes: dto.grantTypes?.length
        ? dto.grantTypes
        : [...MCP_SUPPORTED_GRANT_TYPES],
      isActive: true,
      createdById,
    });
    const saved = await this.oauthClientRepo.save(entity);
    return {
      client: this.sanitizeOAuthClient(saved),
      credentials: {
        clientId,
        clientSecret: rawSecret,
      },
    };
  }

  async updateOAuthClient(id: string, dto: UpdateMcpOAuthClientDto) {
    const record = await this.oauthClientRepo.findOne({ where: { id } });
    if (!record) {
      throw new NotFoundException('MCP OAuth client not found');
    }
    if (dto.name !== undefined) record.name = dto.name;
    if (dto.description !== undefined) record.description = dto.description;
    if (dto.redirectUris !== undefined) record.redirectUris = dto.redirectUris;
    if (dto.allowedScopes !== undefined) record.allowedScopes = dto.allowedScopes;
    if (dto.grantTypes !== undefined) record.grantTypes = dto.grantTypes;
    if (dto.isActive !== undefined) record.isActive = dto.isActive;
    const saved = await this.oauthClientRepo.save(record);
    return this.sanitizeOAuthClient(saved);
  }

  async rotateOAuthClientSecret(id: string) {
    const record = await this.oauthClientRepo.findOne({ where: { id } });
    if (!record) {
      throw new NotFoundException('MCP OAuth client not found');
    }
    const rawSecret = this.cryptoService.generateSecret(32);
    record.clientSecretHash = this.cryptoService.hashSecret(rawSecret);
    await this.oauthClientRepo.save(record);
    return {
      clientId: record.clientId,
      clientSecret: rawSecret,
    };
  }

  async deleteOAuthClient(id: string) {
    const record = await this.oauthClientRepo.findOne({ where: { id } });
    if (!record) {
      throw new NotFoundException('MCP OAuth client not found');
    }
    await this.oauthTokenRepo.delete({ clientId: record.clientId });
    await this.oauthClientRepo.remove(record);
    return { deleted: true, id };
  }

  async getAuditLogs(query: {
    authType?: string;
    toolName?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(Number(query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(query.limit) || 25, 1), 100);
    const qb = this.auditRepo
      .createQueryBuilder('log')
      .orderBy('log.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    if (query.authType) {
      qb.andWhere('log.authType = :authType', { authType: query.authType });
    }
    if (query.toolName) {
      qb.andWhere('log.toolName = :toolName', { toolName: query.toolName });
    }
    if (query.status) {
      qb.andWhere('log.status = :status', { status: query.status });
    }

    const [items, total] = await qb.getManyAndCount();
    return { items, total, page, limit };
  }
}
