import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePermissionAuditLogTable1765700000000
  implements MigrationInterface
{
  name = 'CreatePermissionAuditLogTable1765700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "permission_audit_log" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "createdBy" character varying,
        "updatedBy" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "targetType" character varying(20) NOT NULL,
        "targetId" uuid NOT NULL,
        "targetName" character varying(200),
        "actorId" uuid,
        "actorName" character varying(200),
        "action" character varying(64) NOT NULL,
        "summary" character varying(500) NOT NULL,
        "changes" jsonb NOT NULL DEFAULT '{}'::jsonb,
        CONSTRAINT "PK_permission_audit_log" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_permission_audit_log_target"
      ON "permission_audit_log" ("targetType", "targetId", "createdAt" DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "permission_audit_log"`);
  }
}
