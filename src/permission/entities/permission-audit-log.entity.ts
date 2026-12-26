import { Column, Entity, Index } from 'typeorm';
import { CustomBaseEntity } from 'src/common/entity/custom-base.entity';

export type PermissionAuditTargetType = 'role' | 'user';

@Entity({
  name: 'permission_audit_log'
})
export class PermissionAuditLogEntity extends CustomBaseEntity {
  @Index()
  @Column({ type: 'varchar', length: 20 })
  targetType: PermissionAuditTargetType;

  @Index()
  @Column({ type: 'uuid' })
  targetId: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  targetName?: string | null;

  @Column({ type: 'uuid', nullable: true })
  actorId?: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  actorName?: string | null;

  @Column({ type: 'varchar', length: 64 })
  action: string;

  @Column({ type: 'varchar', length: 500 })
  summary: string;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  changes: Record<string, any>;
}
