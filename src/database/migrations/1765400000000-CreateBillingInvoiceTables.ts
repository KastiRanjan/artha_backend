import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateBillingInvoiceTables1765400000000
  implements MigrationInterface
{
  name = 'CreateBillingInvoiceTables1765400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "invoices" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "invoiceNumber" character varying(64) NOT NULL,
        "billingId" uuid,
        "customerId" uuid,
        "customerName" character varying(200),
        "projectId" uuid,
        "projectName" character varying(200),
        "fiscalYear" character varying(32),
        "issueDate" date NOT NULL,
        "dueDate" date NOT NULL,
        "subtotal" numeric(14,2) NOT NULL DEFAULT 0,
        "discount" numeric(14,2) NOT NULL DEFAULT 0,
        "vatRate" numeric(5,2) NOT NULL DEFAULT 13,
        "vatAmount" numeric(14,2) NOT NULL DEFAULT 0,
        "grandTotal" numeric(14,2) NOT NULL DEFAULT 0,
        "paidAmount" numeric(14,2) NOT NULL DEFAULT 0,
        "status" character varying(24) NOT NULL DEFAULT 'draft',
        "notes" text,
        "createdById" uuid,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_invoices_invoiceNumber" UNIQUE ("invoiceNumber"),
        CONSTRAINT "PK_invoices" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "invoice_line_items" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "invoiceId" uuid NOT NULL,
        "description" text NOT NULL,
        "quantity" numeric(10,2) NOT NULL DEFAULT 1,
        "rate" numeric(14,2) NOT NULL DEFAULT 0,
        "amount" numeric(14,2) NOT NULL DEFAULT 0,
        CONSTRAINT "PK_invoice_line_items" PRIMARY KEY ("id"),
        CONSTRAINT "FK_invoice_line_items_invoice" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "payment_receipts" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "invoiceId" uuid NOT NULL,
        "amount" numeric(14,2) NOT NULL,
        "paymentDate" date NOT NULL,
        "method" character varying(24) NOT NULL DEFAULT 'bank',
        "referenceNo" character varying(120),
        "notes" text,
        "recordedById" uuid,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_receipts" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payment_receipts_invoice" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_receipts"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "invoice_line_items"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "invoices"`);
  }
}
