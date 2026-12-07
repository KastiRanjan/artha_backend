import { CustomBaseEntity } from 'src/common/entity/custom-base.entity';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { OcrBatch } from './ocr-batch.entity';

export enum OcrDocType {
  PURCHASE_INVOICE = 'PURCHASE_INVOICE',
  SALES_INVOICE = 'SALES_INVOICE',
  BANK_STATEMENT = 'BANK_STATEMENT',
  UNKNOWN = 'UNKNOWN'
}

export enum OcrDocStatus {
  QUEUED = 'QUEUED',
  PROCESSING = 'PROCESSING',
  NEEDS_REVIEW = 'NEEDS_REVIEW',
  VERIFIED = 'VERIFIED',
  FAILED = 'FAILED'
}

@Entity('ocr_documents')
export class OcrDocument extends CustomBaseEntity {
  @Index('IDX_ocr_documents_batchId')
  @Column({ type: 'uuid' })
  batchId: string;

  @ManyToOne(() => OcrBatch, (batch) => batch.documents, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'batchId' })
  batch: OcrBatch;

  @Column({ type: 'int', default: 1 })
  pageNumber: number;

  @Column({ length: 255 })
  originalFilename: string;

  @Column({ length: 500 })
  imageUrl: string;

  @Column({ length: 30, default: OcrDocType.UNKNOWN })
  docType: OcrDocType;

  @Index('IDX_ocr_documents_status')
  @Column({ length: 30, default: OcrDocStatus.QUEUED })
  status: OcrDocStatus;

  @Column({ type: 'jsonb', nullable: true })
  extractedJson?: Record<string, any> | null;

  @Column({ type: 'jsonb', nullable: true })
  verifiedJson?: Record<string, any> | null;

  @Column({ default: false })
  mathValid: boolean;

  @Column({ type: 'text', nullable: true })
  confidenceNotes?: string | null;

  @Column({ type: 'text', nullable: true })
  errorMessage?: string | null;

  @Column({ type: 'uuid', nullable: true })
  processedByKeyId?: string | null;

  @Column({ length: 60, nullable: true })
  modelUsed?: string | null;

  @Column({ type: 'uuid', nullable: true })
  verifiedBy?: string | null;

  @Column({ type: 'timestamp', nullable: true })
  verifiedAt?: Date | null;
}
