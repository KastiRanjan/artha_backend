import { CustomBaseEntity } from 'src/common/entity/custom-base.entity';
import { Column, Entity } from 'typeorm';

@Entity('ocr_api_keys')
export class OcrApiKey extends CustomBaseEntity {
  @Column({ length: 100 })
  label: string;

  @Column({ length: 150, nullable: true })
  ownerEmail?: string;

  @Column({ type: 'text' })
  encryptedKey: string;

  @Column({ length: 30 })
  maskedKey: string;

  @Column({ default: true })
  isActive: boolean;

  @Column({ type: 'timestamp', nullable: true })
  rpmCooldownUntil?: Date | null;

  @Column({ length: 10, nullable: true })
  rpdExhaustedDate?: string | null;

  @Column({ type: 'int', default: 0 })
  totalRequests: number;

  @Column({ type: 'text', nullable: true })
  lastError?: string | null;
}
