import { Column, Entity } from 'typeorm';
import { CustomBaseEntity } from 'src/common/entity/custom-base.entity';

export interface DailyReportChannelsConfig {
  email: boolean;
  // Extensible for future channels (e.g. whatsapp, viber, messenger, webhook)
  [key: string]: boolean;
}

export interface DailyReportSectionsConfig {
  attendance: boolean;
  projects?: boolean;
  leaves: boolean;
  tasks: boolean;
  worklogs: boolean;
}

@Entity('daily_report_settings')
export class DailyReportSettings extends CustomBaseEntity {
  @Column({ default: 'daily_admin_report' })
  settingKey: string;

  @Column({ default: false })
  enabled: boolean;

  @Column({ default: '0 18 * * 1-5' })
  cronSchedule: string;

  @Column({ default: 'Asia/Kathmandu' })
  timezone: string;

  @Column({
    type: 'simple-json',
    nullable: true,
  })
  channels: DailyReportChannelsConfig;

  @Column({ type: 'simple-array', nullable: true })
  recipientRoles: string[];

  @Column({ type: 'simple-array', nullable: true })
  recipientEmails: string[];

  @Column({
    type: 'simple-json',
    nullable: true,
  })
  includeSections: DailyReportSectionsConfig;

  @Column({ type: 'timestamp', nullable: true })
  lastRunAt: Date | null;

  @Column({ nullable: true })
  lastModifiedBy: string;

  @Column({ type: 'timestamp', nullable: true })
  lastModifiedAt: Date | null;
}
