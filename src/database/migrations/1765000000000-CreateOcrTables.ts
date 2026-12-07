import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableForeignKey,
  TableIndex
} from 'typeorm';

export class CreateOcrTables1765000000000 implements MigrationInterface {
  name = 'CreateOcrTables1765000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');

    const hasApiKeysTable = await queryRunner.hasTable('ocr_api_keys');
    if (!hasApiKeysTable) {
      await queryRunner.createTable(
        new Table({
          name: 'ocr_api_keys',
          columns: [
            {
              name: 'id',
              type: 'uuid',
              isPrimary: true,
              generationStrategy: 'uuid',
              default: 'uuid_generate_v4()'
            },
            { name: 'createdBy', type: 'varchar', isNullable: true },
            { name: 'updatedBy', type: 'varchar', isNullable: true },
            { name: 'createdAt', type: 'timestamp', default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: 'timestamp', default: 'CURRENT_TIMESTAMP' },
            { name: 'label', type: 'varchar', length: '100' },
            { name: 'ownerEmail', type: 'varchar', length: '150', isNullable: true },
            { name: 'encryptedKey', type: 'text' },
            { name: 'maskedKey', type: 'varchar', length: '30' },
            { name: 'isActive', type: 'boolean', default: true },
            { name: 'rpmCooldownUntil', type: 'timestamp', isNullable: true },
            { name: 'rpdExhaustedDate', type: 'varchar', length: '10', isNullable: true },
            { name: 'totalRequests', type: 'int', default: 0 },
            { name: 'lastError', type: 'text', isNullable: true }
          ]
        }),
        true
      );
    }

    const hasBatchesTable = await queryRunner.hasTable('ocr_batches');
    if (!hasBatchesTable) {
      await queryRunner.createTable(
        new Table({
          name: 'ocr_batches',
          columns: [
            {
              name: 'id',
              type: 'uuid',
              isPrimary: true,
              generationStrategy: 'uuid',
              default: 'uuid_generate_v4()'
            },
            { name: 'createdBy', type: 'varchar', isNullable: true },
            { name: 'updatedBy', type: 'varchar', isNullable: true },
            { name: 'createdAt', type: 'timestamp', default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: 'timestamp', default: 'CURRENT_TIMESTAMP' },
            { name: 'customerId', type: 'uuid', isNullable: true },
            { name: 'title', type: 'varchar', length: '150', isNullable: true },
            { name: 'companyName', type: 'varchar', length: '150' },
            { name: 'panVatNo', type: 'varchar', length: '20' },
            { name: 'status', type: 'varchar', length: '30', default: "'QUEUED'" }
          ]
        }),
        true
      );

      const hasCustomerTable = await queryRunner.hasTable('customer');
      if (hasCustomerTable) {
        await queryRunner.createForeignKey(
          'ocr_batches',
          new TableForeignKey({
            name: 'FK_ocr_batches_customer',
            columnNames: ['customerId'],
            referencedColumnNames: ['id'],
            referencedTableName: 'customer',
            onDelete: 'SET NULL'
          })
        );
      }
    }

    const hasDocumentsTable = await queryRunner.hasTable('ocr_documents');
    if (!hasDocumentsTable) {
      await queryRunner.createTable(
        new Table({
          name: 'ocr_documents',
          columns: [
            {
              name: 'id',
              type: 'uuid',
              isPrimary: true,
              generationStrategy: 'uuid',
              default: 'uuid_generate_v4()'
            },
            { name: 'createdBy', type: 'varchar', isNullable: true },
            { name: 'updatedBy', type: 'varchar', isNullable: true },
            { name: 'createdAt', type: 'timestamp', default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: 'timestamp', default: 'CURRENT_TIMESTAMP' },
            { name: 'batchId', type: 'uuid' },
            { name: 'pageNumber', type: 'int', default: 1 },
            { name: 'originalFilename', type: 'varchar', length: '255' },
            { name: 'imageUrl', type: 'varchar', length: '500' },
            { name: 'docType', type: 'varchar', length: '30', default: "'UNKNOWN'" },
            { name: 'status', type: 'varchar', length: '30', default: "'QUEUED'" },
            { name: 'extractedJson', type: 'jsonb', isNullable: true },
            { name: 'verifiedJson', type: 'jsonb', isNullable: true },
            { name: 'mathValid', type: 'boolean', default: false },
            { name: 'confidenceNotes', type: 'text', isNullable: true },
            { name: 'errorMessage', type: 'text', isNullable: true },
            { name: 'processedByKeyId', type: 'uuid', isNullable: true },
            { name: 'modelUsed', type: 'varchar', length: '60', isNullable: true }
          ]
        }),
        true
      );

      await queryRunner.createForeignKey(
        'ocr_documents',
        new TableForeignKey({
          name: 'FK_ocr_documents_batch',
          columnNames: ['batchId'],
          referencedColumnNames: ['id'],
          referencedTableName: 'ocr_batches',
          onDelete: 'CASCADE'
        })
      );

      await queryRunner.createIndex(
        'ocr_documents',
        new TableIndex({
          name: 'IDX_ocr_documents_batchId',
          columnNames: ['batchId']
        })
      );

      await queryRunner.createIndex(
        'ocr_documents',
        new TableIndex({
          name: 'IDX_ocr_documents_status',
          columnNames: ['status']
        })
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('ocr_documents')) {
      await queryRunner.dropTable('ocr_documents', true);
    }
    if (await queryRunner.hasTable('ocr_batches')) {
      await queryRunner.dropTable('ocr_batches', true);
    }
    if (await queryRunner.hasTable('ocr_api_keys')) {
      await queryRunner.dropTable('ocr_api_keys', true);
    }
  }
}
