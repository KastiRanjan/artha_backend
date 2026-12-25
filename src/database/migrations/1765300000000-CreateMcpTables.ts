import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateMcpTables1765300000000 implements MigrationInterface {
  name = 'CreateMcpTables1765300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mcp_api_keys" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying(120) NOT NULL,
        "description" text,
        "keyPrefix" character varying(32) NOT NULL,
        "keyId" character varying(96) NOT NULL,
        "secretHash" text NOT NULL,
        "scopes" jsonb NOT NULL DEFAULT '[]',
        "isActive" boolean NOT NULL DEFAULT true,
        "expiresAt" TIMESTAMP,
        "lastUsedAt" TIMESTAMP,
        "createdById" uuid,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_mcp_api_keys_keyId" UNIQUE ("keyId"),
        CONSTRAINT "PK_mcp_api_keys" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mcp_oauth_clients" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying(120) NOT NULL,
        "description" text,
        "clientId" character varying(96) NOT NULL,
        "clientSecretHash" text NOT NULL,
        "redirectUris" jsonb NOT NULL DEFAULT '[]',
        "allowedScopes" jsonb NOT NULL DEFAULT '[]',
        "grantTypes" jsonb NOT NULL DEFAULT '["authorization_code","client_credentials","refresh_token"]',
        "isActive" boolean NOT NULL DEFAULT true,
        "createdById" uuid,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_mcp_oauth_clients_clientId" UNIQUE ("clientId"),
        CONSTRAINT "PK_mcp_oauth_clients" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mcp_oauth_auth_codes" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "codeHash" character varying(128) NOT NULL,
        "clientId" character varying(96) NOT NULL,
        "userId" uuid NOT NULL,
        "redirectUri" text NOT NULL,
        "scopes" jsonb NOT NULL DEFAULT '[]',
        "codeChallenge" text,
        "codeChallengeMethod" character varying(16),
        "expiresAt" TIMESTAMP NOT NULL,
        "usedAt" TIMESTAMP,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_mcp_oauth_auth_codes_codeHash" UNIQUE ("codeHash"),
        CONSTRAINT "PK_mcp_oauth_auth_codes" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mcp_oauth_tokens" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "tokenHash" character varying(128) NOT NULL,
        "refreshTokenHash" character varying(128),
        "clientId" character varying(96) NOT NULL,
        "userId" uuid,
        "scopes" jsonb NOT NULL DEFAULT '[]',
        "expiresAt" TIMESTAMP NOT NULL,
        "refreshExpiresAt" TIMESTAMP,
        "revokedAt" TIMESTAMP,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_mcp_oauth_tokens_tokenHash" UNIQUE ("tokenHash"),
        CONSTRAINT "UQ_mcp_oauth_tokens_refreshTokenHash" UNIQUE ("refreshTokenHash"),
        CONSTRAINT "PK_mcp_oauth_tokens" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mcp_audit_logs" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "authType" character varying(16) NOT NULL,
        "actorId" character varying(128) NOT NULL,
        "actorName" character varying(160) NOT NULL,
        "userId" uuid,
        "method" character varying(80) NOT NULL,
        "toolName" character varying(120),
        "arguments" jsonb,
        "status" character varying(16) NOT NULL,
        "errorMessage" text,
        "durationMs" integer NOT NULL DEFAULT 0,
        "ipAddress" character varying(64),
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_mcp_audit_logs" PRIMARY KEY ("id")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "mcp_audit_logs"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "mcp_oauth_tokens"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "mcp_oauth_auth_codes"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "mcp_oauth_clients"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "mcp_api_keys"`);
  }
}
