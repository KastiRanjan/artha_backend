import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  Unique
} from 'typeorm';

import { CustomBaseEntity } from 'src/common/entity/custom-base.entity';
import { UserEntity } from 'src/auth/entity/user.entity';
import { PermissionEntity } from 'src/permission/entities/permission.entity';

export type PermissionOverrideEffect = 'allow' | 'deny';

@Entity({
  name: 'user_permission_override'
})
@Unique(['userId', 'permissionId'])
export class UserPermissionOverrideEntity extends CustomBaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  @Index()
  @Column({ type: 'uuid' })
  permissionId: string;

  @Column({ type: 'varchar', length: 10 })
  effect: PermissionOverrideEffect;

  @Column({ type: 'varchar', length: 255, nullable: true })
  reason?: string | null;

  @Column({ type: 'timestamp', nullable: true })
  startsAt?: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  expiresAt?: Date | null;

  @ManyToOne(() => UserEntity, (user) => user.permissionOverrides, {
    onDelete: 'CASCADE'
  })
  @JoinColumn({ name: 'userId' })
  user: UserEntity;

  @ManyToOne(() => PermissionEntity, {
    onDelete: 'CASCADE'
  })
  @JoinColumn({ name: 'permissionId' })
  permission: PermissionEntity;
}
