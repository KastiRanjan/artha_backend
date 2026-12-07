import { CustomBaseEntity } from 'src/common/entity/custom-base.entity';
import { Customer } from 'src/customers/entities/customer.entity';
import { Column, Entity, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { OcrDocument } from './ocr-document.entity';

export enum OcrBatchStatus {
  QUEUED = 'QUEUED',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
  PARTIAL_FAILURE = 'PARTIAL_FAILURE'
}

@Entity('ocr_batches')
export class OcrBatch extends CustomBaseEntity {
  @Column({ type: 'uuid', nullable: true })
  customerId?: string | null;

  @ManyToOne(() => Customer, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'customerId' })
  customer?: Customer | null;

  @Column({ length: 150, nullable: true })
  title?: string | null;

  @Column({ length: 150 })
  companyName: string;

  @Column({ length: 20 })
  panVatNo: string;

  @Column({ length: 30, default: OcrBatchStatus.QUEUED })
  status: OcrBatchStatus;

  @OneToMany(() => OcrDocument, (doc) => doc.batch, { cascade: true })
  documents: OcrDocument[];
}
