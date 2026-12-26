import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  Unique
} from 'typeorm';

import { CustomBaseEntity } from 'src/common/entity/custom-base.entity';
import { RoleEntity } from 'src/role/entities/role.entity';

@Entity({
  name: 'role_module_attribute'
})
@Unique(['roleId', 'moduleKey'])
export class RoleModuleAttributeEntity extends CustomBaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  roleId: string;

  @Column({ type: 'varchar', length: 100 })
  moduleKey: string;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  attributes: Record<string, any>;

  @ManyToOne(() => RoleEntity, {
    onDelete: 'CASCADE'
  })
  @JoinColumn({ name: 'roleId' })
  role: RoleEntity;
}
