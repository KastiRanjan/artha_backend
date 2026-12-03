import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CustomBaseEntity } from 'src/common/entity/custom-base.entity';
import { EmailTemplateEntity } from 'src/email-template/entities/email-template.entity';

@Entity('email_template_assignments')
export class EmailTemplateAssignment extends CustomBaseEntity {
  @Index({ unique: true })
  @Column()
  eventKey: string;

  @Column()
  eventLabel: string;

  @Column({ default: 'General' })
  category: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column()
  defaultSlug: string;

  @Column({ type: 'uuid', nullable: true })
  templateId: string | null;

  @ManyToOne(() => EmailTemplateEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'templateId' })
  template: EmailTemplateEntity | null;

  @Column({ type: 'simple-json', nullable: true })
  availableVariables: string[];

  @Column({ default: true })
  isActive: boolean;

  @Column({ nullable: true })
  lastModifiedBy: string;

  @Column({ type: 'timestamp', nullable: true })
  lastModifiedAt: Date;
}
