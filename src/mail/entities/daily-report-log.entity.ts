import { Column, Entity } from 'typeorm';
import { CustomBaseEntity } from 'src/common/entity/custom-base.entity';

@Entity('daily_report_logs')
export class DailyReportLog extends CustomBaseEntity {
  @Column()
  reportDate: string;

  @Column({ default: 'email' })
  channel: string;

  @Column({ type: 'simple-array', nullable: true })
  recipients: string[];

  @Column({ default: 'success' })
  status: 'success' | 'partial' | 'failed' | 'skipped';

  @Column({ type: 'simple-json', nullable: true })
  summarySnapshot: Record<string, any>;

  @Column({ type: 'text', nullable: true })
  errorMessage: string | null;

  @Column({ default: 'scheduler' })
  triggeredBy: 'scheduler' | 'manual';
}
