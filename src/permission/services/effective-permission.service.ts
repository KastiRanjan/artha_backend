import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Connection, Repository } from 'typeorm';

import { UserEntity } from 'src/auth/entity/user.entity';
import { RoleEntity } from 'src/role/entities/role.entity';
import { PermissionEntity } from 'src/permission/entities/permission.entity';
import {
  PermissionOverrideEffect,
  UserPermissionOverrideEntity
} from 'src/permission/entities/user-permission-override.entity';
import { RoleModuleAttributeEntity } from 'src/permission/entities/role-module-attribute.entity';
import { UserModuleAttributeEntity } from 'src/permission/entities/user-module-attribute.entity';

export interface PermissionOverrideInput {
  permissionId: string;
  effect: PermissionOverrideEffect;
  reason?: string | null;
}

export interface UpdateUserPermissionsPayload {
  overrides?: PermissionOverrideInput[];
  userAttributes?: Record<string, Record<string, any>>;
}

export interface UserPermissionStateResponse {
  userId: string;
  userName: string;
  userEmail: string;
  role: {
    id: string;
    name: string;
    displayName: string;
  } | null;
  rolePermissionIds: string[];
  overrides: Array<{
    permissionId: string;
    effect: PermissionOverrideEffect;
    reason?: string | null;
  }>;
  effectivePermissionIds: string[];
  roleAttributes: Record<string, Record<string, any>>;
  userAttributes: Record<string, Record<string, any>>;
  effectiveAttributes: Record<string, Record<string, any>>;
}

@Injectable()
export class EffectivePermissionService {
  constructor(
    @InjectRepository(UserPermissionOverrideEntity)
    private readonly overrideRepo: Repository<UserPermissionOverrideEntity>,
    @InjectRepository(RoleModuleAttributeEntity)
    private readonly roleAttrRepo: Repository<RoleModuleAttributeEntity>,
    @InjectRepository(UserModuleAttributeEntity)
    private readonly userAttrRepo: Repository<UserModuleAttributeEntity>,
    private readonly connection: Connection
  ) {}

  /**
   * Pure helper: Effective = (Role ∪ Allow) \ Deny
   */
  static resolveEffectivePermissions(user: UserEntity): PermissionEntity[] {
    const rolePerms = Array.isArray(user?.role?.permission)
      ? user.role.permission
      : [];
    const overrides = Array.isArray(user?.permissionOverrides)
      ? user.permissionOverrides
      : [];

    const denyIds = new Set<string>();
    const map = new Map<string, PermissionEntity>();

    for (const perm of rolePerms) {
      if (perm?.id) {
        map.set(perm.id.toString(), perm);
      }
    }

    for (const ov of overrides) {
      if (!ov) continue;
      const permId = (ov.permissionId || ov.permission?.id || '').toString();
      if (!permId) continue;

      if (ov.effect === 'deny') {
        denyIds.add(permId);
      } else if (ov.effect === 'allow' && ov.permission) {
        map.set(permId, ov.permission);
      }
    }

    for (const id of denyIds) {
      map.delete(id);
    }

    return Array.from(map.values());
  }

  /**
   * Pure helper: Check whether a user has an explicit 'deny' override for (path, method)
   */
  static isExplicitlyDenied(
    user: UserEntity,
    path: string,
    method: string
  ): boolean {
    const overrides = Array.isArray(user?.permissionOverrides)
      ? user.permissionOverrides
      : [];
    const normalizedMethod = (method || '').toLowerCase();

    return overrides.some(
      (ov) =>
        ov?.effect === 'deny' &&
        ov.permission &&
        ov.permission.path === path &&
        ov.permission.method?.toLowerCase() === normalizedMethod
    );
  }

  /**
   * Pure helper: Merge role-level and user-level partial module attributes.
   * User-level attribute keys override role-level keys for the same module.
   */
  static mergeAttributes(
    roleAttrs: Array<{ moduleKey: string; attributes: Record<string, any> }>,
    userAttrs: Array<{ moduleKey: string; attributes: Record<string, any> }>
  ): Record<string, Record<string, any>> {
    const merged: Record<string, Record<string, any>> = {};

    for (const item of roleAttrs || []) {
      if (!item?.moduleKey) continue;
      merged[item.moduleKey] = { ...(item.attributes || {}) };
    }

    for (const item of userAttrs || []) {
      if (!item?.moduleKey) continue;
      merged[item.moduleKey] = {
        ...(merged[item.moduleKey] || {}),
        ...(item.attributes || {})
      };
    }

    return merged;
  }

  private toAttributeMap(
    rows: Array<{ moduleKey: string; attributes: Record<string, any> }>
  ): Record<string, Record<string, any>> {
    const result: Record<string, Record<string, any>> = {};
    for (const row of rows || []) {
      if (row?.moduleKey) {
        result[row.moduleKey] = { ...(row.attributes || {}) };
      }
    }
    return result;
  }

  private isSuperuserRoleName(roleName?: string): boolean {
    const normalized = String(roleName || '').trim().toLowerCase();
    return (
      normalized === 'superuser' ||
      normalized === 'super_user' ||
      normalized === 'superadmin' ||
      normalized === 'super admin'
    );
  }

  private assertCanModifyTargetUser(
    actor: UserEntity | undefined,
    targetUser: UserEntity
  ): void {
    const actorRole = actor?.role?.name || '';
    const targetRole = targetUser?.role?.name || '';
    if (
      this.isSuperuserRoleName(targetRole) &&
      !this.isSuperuserRoleName(actorRole)
    ) {
      throw new ForbiddenException(
        'Only a superuser can modify permissions for a superuser account.'
      );
    }
  }

  async getEffectiveAttributesForUser(
    userId: string,
    roleId?: string
  ): Promise<Record<string, Record<string, any>>> {
    const [roleAttrs, userAttrs] = await Promise.all([
      roleId ? this.roleAttrRepo.find({ where: { roleId } }) : Promise.resolve([]),
      userId ? this.userAttrRepo.find({ where: { userId } }) : Promise.resolve([])
    ]);
    return EffectivePermissionService.mergeAttributes(roleAttrs, userAttrs);
  }

  async getUserPermissionState(
    userId: string
  ): Promise<UserPermissionStateResponse> {
    const userRepo = this.connection.getRepository(UserEntity);
    const user = await userRepo.findOne(userId, {
      relations: [
        'role',
        'role.permission',
        'permissionOverrides',
        'permissionOverrides.permission'
      ]
    });

    if (!user) {
      throw new NotFoundException(`User ${userId} not found`);
    }

    const [roleAttrRows, userAttrRows] = await Promise.all([
      user.roleId
        ? this.roleAttrRepo.find({ where: { roleId: user.roleId } })
        : Promise.resolve([]),
      this.userAttrRepo.find({ where: { userId } })
    ]);

    const rolePermissionIds = (user.role?.permission || []).map((p) =>
      p.id.toString()
    );
    const overrides = (user.permissionOverrides || []).map((ov) => ({
      permissionId: ov.permissionId.toString(),
      effect: ov.effect,
      reason: ov.reason || null
    }));
    const effectivePermissionIds =
      EffectivePermissionService.resolveEffectivePermissions(user).map((p) =>
        p.id.toString()
      );

    return {
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      role: user.role
        ? {
            id: user.role.id,
            name: user.role.name,
            displayName: user.role.displayName || user.role.name
          }
        : null,
      rolePermissionIds,
      overrides,
      effectivePermissionIds,
      roleAttributes: this.toAttributeMap(roleAttrRows),
      userAttributes: this.toAttributeMap(userAttrRows),
      effectiveAttributes: EffectivePermissionService.mergeAttributes(
        roleAttrRows,
        userAttrRows
      )
    };
  }

  async updateUserPermissions(
    userId: string,
    payload: UpdateUserPermissionsPayload,
    actor?: UserEntity
  ): Promise<UserPermissionStateResponse> {
    const userRepo = this.connection.getRepository(UserEntity);
    const targetUser = await userRepo.findOne(userId, {
      relations: ['role', 'role.permission']
    });
    if (!targetUser) {
      throw new NotFoundException(`User ${userId} not found`);
    }

    this.assertCanModifyTargetUser(actor, targetUser);

    const overridesInput = Array.isArray(payload?.overrides)
      ? payload.overrides
      : undefined;
    const userAttributesInput =
      payload?.userAttributes && typeof payload.userAttributes === 'object'
        ? payload.userAttributes
        : undefined;

    if (overridesInput) {
      for (const ov of overridesInput) {
        if (
          !ov?.permissionId ||
          (ov.effect !== 'allow' && ov.effect !== 'deny')
        ) {
          throw new BadRequestException(
            'Each override must include a valid permissionId and effect ("allow" or "deny").'
          );
        }
      }
    }

    await this.connection.transaction(async (manager) => {
      if (overridesInput !== undefined) {
        const txOverrideRepo = manager.getRepository(
          UserPermissionOverrideEntity
        );
        await txOverrideRepo.delete({ userId });

        // Deduplicate by permissionId (last entry wins)
        const deduped = new Map<string, PermissionOverrideInput>();
        for (const ov of overridesInput) {
          deduped.set(ov.permissionId.toString(), ov);
        }

        if (deduped.size > 0) {
          const entities = Array.from(deduped.values()).map((ov) =>
            txOverrideRepo.create({
              userId,
              permissionId: ov.permissionId.toString(),
              effect: ov.effect,
              reason: ov.reason ? ov.reason.slice(0, 255) : null,
              updatedBy: actor?.id || null
            })
          );
          await txOverrideRepo.save(entities);
        }
      }

      if (userAttributesInput !== undefined) {
        const txUserAttrRepo = manager.getRepository(UserModuleAttributeEntity);
        await txUserAttrRepo.delete({ userId });

        const rows = Object.entries(userAttributesInput)
          .filter(
            ([key, val]) =>
              key && val && typeof val === 'object' && Object.keys(val).length > 0
          )
          .map(([moduleKey, attributes]) =>
            txUserAttrRepo.create({
              userId,
              moduleKey: moduleKey.slice(0, 100),
              attributes,
              updatedBy: actor?.id || null
            })
          );

        if (rows.length > 0) {
          await txUserAttrRepo.save(rows);
        }
      }
    });

    return this.getUserPermissionState(userId);
  }

  async resetUserPermissions(
    userId: string,
    actor?: UserEntity
  ): Promise<UserPermissionStateResponse> {
    const userRepo = this.connection.getRepository(UserEntity);
    const targetUser = await userRepo.findOne(userId, { relations: ['role'] });
    if (!targetUser) {
      throw new NotFoundException(`User ${userId} not found`);
    }

    this.assertCanModifyTargetUser(actor, targetUser);

    await this.connection.transaction(async (manager) => {
      await manager.getRepository(UserPermissionOverrideEntity).delete({ userId });
      await manager.getRepository(UserModuleAttributeEntity).delete({ userId });
    });

    return this.getUserPermissionState(userId);
  }

  async getRoleAttributes(
    roleId: string
  ): Promise<Record<string, Record<string, any>>> {
    const roleRepo = this.connection.getRepository(RoleEntity);
    const role = await roleRepo.findOne(roleId);
    if (!role) {
      throw new NotFoundException(`Role ${roleId} not found`);
    }
    const rows = await this.roleAttrRepo.find({ where: { roleId } });
    return this.toAttributeMap(rows);
  }

  async updateRoleAttributes(
    roleId: string,
    attributes: Record<string, Record<string, any>>,
    actor?: UserEntity
  ): Promise<Record<string, Record<string, any>>> {
    const roleRepo = this.connection.getRepository(RoleEntity);
    const role = await roleRepo.findOne(roleId);
    if (!role) {
      throw new NotFoundException(`Role ${roleId} not found`);
    }

    await this.connection.transaction(async (manager) => {
      const txRoleAttrRepo = manager.getRepository(RoleModuleAttributeEntity);
      await txRoleAttrRepo.delete({ roleId });

      const rows = Object.entries(attributes || {})
        .filter(
          ([key, val]) =>
            key && val && typeof val === 'object' && Object.keys(val).length > 0
        )
        .map(([moduleKey, moduleAttrs]) =>
          txRoleAttrRepo.create({
            roleId,
            moduleKey: moduleKey.slice(0, 100),
            attributes: moduleAttrs,
            updatedBy: actor?.id || null
          })
        );

      if (rows.length > 0) {
        await txRoleAttrRepo.save(rows);
      }
    });

    return this.getRoleAttributes(roleId);
  }
}
