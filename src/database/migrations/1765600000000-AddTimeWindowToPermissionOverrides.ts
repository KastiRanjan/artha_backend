import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTimeWindowToPermissionOverrides1765600000000
  implements MigrationInterface
{
  name = 'AddTimeWindowToPermissionOverrides1765600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user_permission_override" ADD COLUMN IF NOT EXISTS "startsAt" TIMESTAMP NULL`
    );
    await queryRunner.query(
      `ALTER TABLE "user_permission_override" ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMP NULL`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user_permission_override" DROP COLUMN IF EXISTS "expiresAt"`
    );
    await queryRunner.query(
      `ALTER TABLE "user_permission_override" DROP COLUMN IF EXISTS "startsAt"`
    );
  }
}
