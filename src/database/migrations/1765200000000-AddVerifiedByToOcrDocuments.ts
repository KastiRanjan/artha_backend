import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddVerifiedByToOcrDocuments1765200000000
  implements MigrationInterface
{
  name = 'AddVerifiedByToOcrDocuments1765200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const hasTable = await queryRunner.hasTable('ocr_documents');
    if (hasTable) {
      if (!(await queryRunner.hasColumn('ocr_documents', 'verifiedBy'))) {
        await queryRunner.addColumn(
          'ocr_documents',
          new TableColumn({
            name: 'verifiedBy',
            type: 'uuid',
            isNullable: true
          })
        );
      }
      if (!(await queryRunner.hasColumn('ocr_documents', 'verifiedAt'))) {
        await queryRunner.addColumn(
          'ocr_documents',
          new TableColumn({
            name: 'verifiedAt',
            type: 'timestamp',
            isNullable: true
          })
        );
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasTable = await queryRunner.hasTable('ocr_documents');
    if (hasTable) {
      if (await queryRunner.hasColumn('ocr_documents', 'verifiedAt')) {
        await queryRunner.dropColumn('ocr_documents', 'verifiedAt');
      }
      if (await queryRunner.hasColumn('ocr_documents', 'verifiedBy')) {
        await queryRunner.dropColumn('ocr_documents', 'verifiedBy');
      }
    }
  }
}
