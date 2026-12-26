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

@Entity({
  name: 'user_module_attribute'
})
@Unique(['userId', 'moduleKey'])
export class UserModuleAttributeEntity extends CustomBaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 100 })
  moduleKey: string;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  attributes: Record<string, any>;

  @ManyToOne(() => UserEntity, {
    onDelete: 'CASCADE'
  })
  @JoinColumn({ name: 'userId' })
  user: UserEntity;
}
