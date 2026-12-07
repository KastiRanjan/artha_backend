import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddModelUsageToOcrApiKeys1765100000000
  implements MigrationInterface
{
  name = 'AddModelUsageToOcrApiKeys1765100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const hasTable = await queryRunner.hasTable('ocr_api_keys');
    if (hasTable) {
      const hasCol = await queryRunner.hasColumn('ocr_api_keys', 'modelUsage');
      if (!hasCol) {
        await queryRunner.addColumn(
          'ocr_api_keys',
          new TableColumn({
            name: 'modelUsage',
            type: 'jsonb',
            isNullable: true
          })
        );
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasTable = await queryRunner.hasTable('ocr_api_keys');
    if (hasTable) {
      const hasCol = await queryRunner.hasColumn('ocr_api_keys', 'modelUsage');
      if (hasCol) {
        await queryRunner.dropColumn('ocr_api_keys', 'modelUsage');
      }
    }
  }
}
