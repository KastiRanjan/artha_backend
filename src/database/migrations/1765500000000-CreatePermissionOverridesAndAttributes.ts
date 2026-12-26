import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePermissionOverridesAndAttributes1765500000000
  implements MigrationInterface
{
  name = 'CreatePermissionOverridesAndAttributes1765500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_permission_override" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "createdBy" character varying,
        "updatedBy" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "userId" uuid NOT NULL,
        "permissionId" uuid NOT NULL,
        "effect" character varying(10) NOT NULL,
        "reason" character varying(255),
        CONSTRAINT "PK_user_permission_override" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_user_permission_override_user_perm" UNIQUE ("userId", "permissionId"),
        CONSTRAINT "CHK_user_permission_override_effect" CHECK ("effect" IN ('allow', 'deny')),
        CONSTRAINT "FK_user_permission_override_user" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_user_permission_override_permission" FOREIGN KEY ("permissionId") REFERENCES "permission"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_user_permission_override_userId"
      ON "user_permission_override" ("userId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_user_permission_override_permissionId"
      ON "user_permission_override" ("permissionId")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "role_module_attribute" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "createdBy" character varying,
        "updatedBy" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "roleId" uuid NOT NULL,
        "moduleKey" character varying(100) NOT NULL,
        "attributes" jsonb NOT NULL DEFAULT '{}'::jsonb,
        CONSTRAINT "PK_role_module_attribute" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_role_module_attribute_role_module" UNIQUE ("roleId", "moduleKey"),
        CONSTRAINT "FK_role_module_attribute_role" FOREIGN KEY ("roleId") REFERENCES "role"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_role_module_attribute_roleId"
      ON "role_module_attribute" ("roleId")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_module_attribute" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "createdBy" character varying,
        "updatedBy" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "userId" uuid NOT NULL,
        "moduleKey" character varying(100) NOT NULL,
        "attributes" jsonb NOT NULL DEFAULT '{}'::jsonb,
        CONSTRAINT "PK_user_module_attribute" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_user_module_attribute_user_module" UNIQUE ("userId", "moduleKey"),
        CONSTRAINT "FK_user_module_attribute_user" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_user_module_attribute_userId"
      ON "user_module_attribute" ("userId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "user_module_attribute"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "role_module_attribute"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "user_permission_override"`);
  }
}
