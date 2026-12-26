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
import {
  PermissionAuditLogEntity,
  PermissionAuditTargetType
} from 'src/permission/entities/permission-audit-log.entity';

export interface PermissionOverrideInput {
  permissionId: string;
  effect: PermissionOverrideEffect;
  reason?: string | null;
  startsAt?: string | Date | null;
  expiresAt?: string | Date | null;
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
    startsAt?: string | null;
    expiresAt?: string | null;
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
    @InjectRepository(PermissionAuditLogEntity)
    private readonly auditLogRepo: Repository<PermissionAuditLogEntity>,
    private readonly connection: Connection
  ) {}

  async recordAuditLog(params: {
    targetType: PermissionAuditTargetType;
    targetId: string;
    targetName?: string | null;
    actor?: UserEntity;
    action: string;
    summary: string;
    changes?: Record<string, any>;
  }): Promise<PermissionAuditLogEntity | null> {
    try {
      const entry = this.auditLogRepo.create({
        targetType: params.targetType,
        targetId: params.targetId,
        targetName: params.targetName || null,
        actorId: params.actor?.id || null,
        actorName: params.actor?.name || params.actor?.email || 'System',
        action: params.action,
        summary: params.summary.slice(0, 500),
        changes: params.changes || {},
        createdBy: params.actor?.id || null
      });
      return await this.auditLogRepo.save(entry);
    } catch (_err) {
      return null;
    }
  }

  async getAuditLogs(params: {
    targetType?: PermissionAuditTargetType;
    targetId?: string;
    limit?: number;
  }): Promise<PermissionAuditLogEntity[]> {
    const where: Record<string, any> = {};
    if (params.targetType) where.targetType = params.targetType;
    if (params.targetId) where.targetId = params.targetId;
    const take = Math.min(Math.max(Number(params.limit) || 50, 1), 200);
    return this.auditLogRepo.find({
      where,
      order: { createdAt: 'DESC' },
      take
    });
  }

  /**
   * Pure helper: Check whether a time-bound override is active at `now`.
   */
  static isOverrideActive(
    ov: { startsAt?: Date | string | null; expiresAt?: Date | string | null },
    now: Date = new Date()
  ): boolean {
    if (!ov) return false;
    const nowMs = now.getTime();
    if (ov.startsAt) {
      const startMs = new Date(ov.startsAt).getTime();
      if (!Number.isNaN(startMs) && startMs > nowMs) return false;
    }
    if (ov.expiresAt) {
      const endMs = new Date(ov.expiresAt).getTime();
      if (!Number.isNaN(endMs) && endMs <= nowMs) return false;
    }
    return true;
  }

  /**
   * Pure helper: Effective = (Role ∪ ActiveAllow) \ ActiveDeny
   */
  static resolveEffectivePermissions(
    user: UserEntity,
    now: Date = new Date()
  ): PermissionEntity[] {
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
      if (!ov || !EffectivePermissionService.isOverrideActive(ov, now)) continue;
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
   * Pure helper: Check whether a user has an active explicit 'deny' override for (path, method)
   */
  static isExplicitlyDenied(
    user: UserEntity,
    path: string,
    method: string,
    now: Date = new Date()
  ): boolean {
    const overrides = Array.isArray(user?.permissionOverrides)
      ? user.permissionOverrides
      : [];
    const normalizedMethod = (method || '').toLowerCase();

    return overrides.some(
      (ov) =>
        ov?.effect === 'deny' &&
        EffectivePermissionService.isOverrideActive(ov, now) &&
        ov.permission &&
        ov.permission.path === path &&
        ov.permission.method?.toLowerCase() === normalizedMethod
    );
  }

  /**
   * Pure policy helper: enforce ownership condition & editable field allowlist on record edits.
   */
  static assertCanEditRecord(params: {
    user?: UserEntity | null;
    moduleKey: string;
    record: Record<string, any>;
    payload: Record<string, any>;
    effectiveAttributes?: Record<string, Record<string, any>>;
  }): void {
    const { user, moduleKey, record, payload, effectiveAttributes } = params;
    if (!user) return;

    const roleName = String(user.role?.name || '').trim().toLowerCase();
    if (
      roleName === 'superuser' ||
      roleName === 'super_user' ||
      roleName === 'superadmin' ||
      roleName === 'super admin'
    ) {
      return;
    }

    const policy = effectiveAttributes?.[moduleKey] || {};
    const ownership: string | undefined = policy.ownership;

    if (ownership === 'created_by_me') {
      const creatorId =
        record?.createdBy || record?.userId || record?.createdById || null;
      if (creatorId && creatorId !== user.id) {
        throw new ForbiddenException(
          'You can only edit items you created.'
        );
      }
      if (!creatorId) {
        throw new ForbiddenException(
          'You can only edit items you created.'
        );
      }
    } else if (ownership === 'assigned_to_me') {
      const creatorId =
        record?.createdBy || record?.userId || record?.createdById || null;
      const isCreator = !!creatorId && creatorId === user.id;
      const isLead =
        record?.projectLeadId === user.id ||
        record?.projectLead?.id === user.id ||
        record?.projectManagerId === user.id ||
        record?.projectManager?.id === user.id;
      const isAssignee =
        Array.isArray(record?.assignees) &&
        record.assignees.some((u: any) => (u?.id || u) === user.id);
      const isMember =
        Array.isArray(record?.users) &&
        record.users.some((u: any) => (u?.id || u) === user.id);
      if (!isCreator && !isLead && !isAssignee && !isMember) {
        throw new ForbiddenException(
          'You can only edit items assigned to you.'
        );
      }
    }

    if (
      Array.isArray(policy.editableFields) &&
      policy.editableFields.length > 0 &&
      payload &&
      typeof payload === 'object'
    ) {
      const allowed = new Set<string>(policy.editableFields);
      const disallowed = Object.keys(payload).filter(
        (key) => payload[key] !== undefined && !allowed.has(key)
      );
      if (disallowed.length > 0) {
        throw new ForbiddenException(
          `You are not permitted to edit field(s): ${disallowed.join(', ')}`
        );
      }
    }
  }

  /**
   * Static helper for domain services (avoids circular module imports).
   */
  static async loadEffectiveAttributesForUser(
    manager: any,
    user?: UserEntity | null
  ): Promise<Record<string, Record<string, any>>> {
    if (!manager || !user) return {};
    try {
      const [roleAttrs, userAttrs] = await Promise.all([
        user.roleId
          ? manager
              .getRepository(RoleModuleAttributeEntity)
              .find({ where: { roleId: user.roleId } })
          : Promise.resolve([]),
        user.id
          ? manager
              .getRepository(UserModuleAttributeEntity)
              .find({ where: { userId: user.id } })
          : Promise.resolve([])
      ]);
      return EffectivePermissionService.mergeAttributes(roleAttrs, userAttrs);
    } catch (_err) {
      return {};
    }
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
      reason: ov.reason || null,
      startsAt: ov.startsAt ? new Date(ov.startsAt).toISOString() : null,
      expiresAt: ov.expiresAt ? new Date(ov.expiresAt).toISOString() : null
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
              startsAt: ov.startsAt ? new Date(ov.startsAt) : null,
              expiresAt: ov.expiresAt ? new Date(ov.expiresAt) : null,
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

    const grantCount = (overridesInput || []).filter((o) => o.effect === 'allow').length;
    const denyCount = (overridesInput || []).filter((o) => o.effect === 'deny').length;
    const timedCount = (overridesInput || []).filter((o) => !!o.expiresAt || !!o.startsAt).length;
    const attrModules = Object.keys(userAttributesInput || {}).filter(
      (k) => userAttributesInput?.[k] && Object.keys(userAttributesInput[k]).length > 0
    );
    const summaryParts: string[] = [];
    if (overridesInput !== undefined) {
      summaryParts.push(`${grantCount} allow, ${denyCount} deny${timedCount > 0 ? ` (${timedCount} time-bound)` : ''}`);
    }
    if (userAttributesInput !== undefined) {
      summaryParts.push(`${attrModules.length} custom attribute module${attrModules.length === 1 ? '' : 's'}`);
    }
    await this.recordAuditLog({
      targetType: 'user',
      targetId: userId,
      targetName: targetUser.name || targetUser.email,
      actor,
      action: 'user_overrides_updated',
      summary: `Updated user overrides: ${summaryParts.join('; ') || 'no changes'}.`,
      changes: {
        grantCount,
        denyCount,
        timedCount,
        attrModules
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

    await this.recordAuditLog({
      targetType: 'user',
      targetId: userId,
      targetName: targetUser.name || targetUser.email,
      actor,
      action: 'user_overrides_reset',
      summary: 'Reset all custom overrides and attributes back to role defaults.',
      changes: {}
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

    const attrModules = Object.keys(attributes || {}).filter(
      (k) => attributes?.[k] && Object.keys(attributes[k]).length > 0
    );
    await this.recordAuditLog({
      targetType: 'role',
      targetId: roleId,
      targetName: role.displayName || role.name,
      actor,
      action: 'role_attributes_updated',
      summary: `Updated role partial attributes for ${attrModules.length} module${attrModules.length === 1 ? '' : 's'}.`,
      changes: { attrModules }
    });

    return this.getRoleAttributes(roleId);
  }
}
