import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { PermissionsService } from 'src/permission/permissions.service';
import { PermissionsController } from 'src/permission/permissions.controller';
import { PermissionRepository } from 'src/permission/permission.repository';
import { UniqueValidatorPipe } from 'src/common/pipes/unique-validator.pipe';
import { AuthModule } from 'src/auth/auth.module';
import { PermissionSeedService } from './services/permission-seed.service';
import { PermissionSeedController } from './controllers/permission-seed.controller';
import { LoadPermissionMisc } from './misc/load-permission.misc';
import { EffectivePermissionService } from './services/effective-permission.service';
import { UserPermissionOverrideEntity } from './entities/user-permission-override.entity';
import { RoleModuleAttributeEntity } from './entities/role-module-attribute.entity';
import { UserModuleAttributeEntity } from './entities/user-module-attribute.entity';
import { PermissionAuditLogEntity } from './entities/permission-audit-log.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PermissionRepository,
      UserPermissionOverrideEntity,
      RoleModuleAttributeEntity,
      UserModuleAttributeEntity,
      PermissionAuditLogEntity
    ]),
    AuthModule
  ],
  exports: [
    PermissionsService,
    PermissionSeedService,
    EffectivePermissionService
  ],
  controllers: [PermissionsController, PermissionSeedController],
  providers: [
    PermissionsService,
    UniqueValidatorPipe,
    PermissionSeedService,
    LoadPermissionMisc,
    EffectivePermissionService
  ]
})
export class PermissionsModule {}
