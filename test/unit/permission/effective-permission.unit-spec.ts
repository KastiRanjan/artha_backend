import { EffectivePermissionService } from 'src/permission/services/effective-permission.service';
import { PermissionGuard } from 'src/common/guard/permission.guard';
import { Reflector } from '@nestjs/core';

const makePerm = (
  id: string,
  method: string,
  path: string,
  resource = 'billing'
) => ({
  id,
  method,
  path,
  resource,
  description: `${method.toUpperCase()} ${path}`
});

describe('EffectivePermissionService & PermissionGuard overrides', () => {
  it('resolves role baseline permissions when no overrides exist', () => {
    const p1 = makePerm('p1', 'get', '/projects', 'projects');
    const user: any = {
      id: 'u1',
      role: { name: 'auditjunior', permission: [p1] },
      permissionOverrides: []
    };

    const effective =
      EffectivePermissionService.resolveEffectivePermissions(user);
    expect(effective.map((p) => p.id)).toEqual(['p1']);
  });

  it('grants extra permissions via allow overrides', () => {
    const p1 = makePerm('p1', 'get', '/projects', 'projects');
    const p2 = makePerm('p2', 'get', '/billing/invoices', 'billing');
    const user: any = {
      id: 'u1',
      role: { name: 'auditjunior', permission: [p1] },
      permissionOverrides: [
        { permissionId: 'p2', effect: 'allow', permission: p2 }
      ]
    };

    const effective =
      EffectivePermissionService.resolveEffectivePermissions(user);
    expect(effective.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
  });

  it('revokes inherited permissions via deny overrides (deny wins over allow)', () => {
    const p1 = makePerm('p1', 'get', '/projects', 'projects');
    const p2 = makePerm('p2', 'delete', '/projects/:id', 'projects');
    const user: any = {
      id: 'u1',
      role: { name: 'projectmanager', permission: [p1, p2] },
      permissionOverrides: [
        { permissionId: 'p2', effect: 'deny', permission: p2 }
      ]
    };

    const effective =
      EffectivePermissionService.resolveEffectivePermissions(user);
    expect(effective.map((p) => p.id)).toEqual(['p1']);
    expect(
      EffectivePermissionService.isExplicitlyDenied(
        user,
        '/projects/:id',
        'DELETE'
      )
    ).toBe(true);
    expect(
      EffectivePermissionService.isExplicitlyDenied(user, '/projects', 'GET')
    ).toBe(false);
  });

  it('merges role and user partial module attributes with user precedence', () => {
    const merged = EffectivePermissionService.mergeAttributes(
      [
        {
          moduleKey: 'projects',
          attributes: {
            scope: 'assigned',
            canViewBudget: false,
            canExport: true
          }
        },
        {
          moduleKey: 'billing',
          attributes: { scope: 'own', canRecordPayments: false }
        }
      ],
      [
        {
          moduleKey: 'projects',
          attributes: { scope: 'team', canViewBudget: true }
        },
        {
          moduleKey: 'worklogs',
          attributes: { scope: 'team', canApproveTeam: true }
        }
      ]
    );

    expect(merged.projects).toEqual({
      scope: 'team',
      canViewBudget: true,
      canExport: true
    });
    expect(merged.billing).toEqual({ scope: 'own', canRecordPayments: false });
    expect(merged.worklogs).toEqual({ scope: 'team', canApproveTeam: true });
  });

  it('PermissionGuard allows granted route and blocks denied route (including administrator read-only)', async () => {
    const guard = new PermissionGuard(new Reflector());
    const billingPerm = makePerm('b1', 'get', '/billing/invoices', 'billing');
    const projectsPerm = makePerm('p1', 'get', '/projects', 'projects');

    const makeCtx = (user: any, method: string, path: string): any => ({
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({
          url: path,
          originalUrl: path,
          method,
          route: { path },
          user
        })
      })
    });

    const juniorWithGrant = {
      id: 'u-jr',
      role: { name: 'auditjunior', permission: [projectsPerm] },
      permissionOverrides: [
        { permissionId: 'b1', effect: 'allow', permission: billingPerm }
      ]
    };
    expect(
      await guard.canActivate(
        makeCtx(juniorWithGrant, 'GET', '/billing/invoices')
      )
    ).toBe(true);

    const juniorWithDeny = {
      id: 'u-jr2',
      role: { name: 'auditjunior', permission: [projectsPerm] },
      permissionOverrides: [
        { permissionId: 'p1', effect: 'deny', permission: projectsPerm }
      ]
    };
    expect(
      await guard.canActivate(makeCtx(juniorWithDeny, 'GET', '/projects'))
    ).toBe(false);

    const adminWithDeny = {
      id: 'u-adm',
      role: { name: 'administrator', permission: [] },
      permissionOverrides: [
        { permissionId: 'b1', effect: 'deny', permission: billingPerm }
      ]
    };
    expect(
      await guard.canActivate(
        makeCtx(adminWithDeny, 'GET', '/billing/invoices')
      )
    ).toBe(false);

    const superuser = {
      id: 'u-su',
      role: { name: 'superuser', permission: [] },
      permissionOverrides: [
        { permissionId: 'b1', effect: 'deny', permission: billingPerm }
      ]
    };
    expect(
      await guard.canActivate(makeCtx(superuser, 'GET', '/billing/invoices'))
    ).toBe(true);
  });

  it('respects startsAt and expiresAt time windows on user overrides', () => {
    const p1 = makePerm('p1', 'get', '/projects', 'projects');
    const p2 = makePerm('p2', 'get', '/billing/invoices', 'billing');
    const p3 = makePerm('p3', 'get', '/reports', 'reports');
    const now = new Date('2026-12-26T12:00:00Z');

    const user: any = {
      id: 'u-time',
      role: { name: 'auditjunior', permission: [p1] },
      permissionOverrides: [
        {
          permissionId: 'p2',
          effect: 'allow',
          permission: p2,
          expiresAt: new Date('2026-12-29T12:00:00Z') // active (+3d)
        },
        {
          permissionId: 'p3',
          effect: 'allow',
          permission: p3,
          expiresAt: new Date('2026-12-25T12:00:00Z') // expired (-1d)
        }
      ]
    };

    const effective = EffectivePermissionService.resolveEffectivePermissions(user, now);
    expect(effective.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
  });

  it('enforces ownership and editable field allowlists on record updates', () => {
    const junior: any = { id: 'u-1', role: { name: 'auditjunior' } };
    const su: any = { id: 'u-su', role: { name: 'superuser' } };

    // Ownership: created_by_me
    expect(() =>
      EffectivePermissionService.assertCanEditRecord({
        user: junior,
        moduleKey: 'tasks',
        record: { createdBy: 'u-2' },
        payload: { name: 'Hacked' },
        effectiveAttributes: { tasks: { ownership: 'created_by_me' } }
      })
    ).toThrow('You can only edit items you created.');

    expect(() =>
      EffectivePermissionService.assertCanEditRecord({
        user: junior,
        moduleKey: 'tasks',
        record: { createdBy: 'u-1' },
        payload: { status: 'completed' },
        effectiveAttributes: {
          tasks: {
            ownership: 'created_by_me',
            editableFields: ['status', 'description']
          }
        }
      })
    ).not.toThrow();

    // Field allowlist
    expect(() =>
      EffectivePermissionService.assertCanEditRecord({
        user: junior,
        moduleKey: 'tasks',
        record: { createdBy: 'u-1' },
        payload: { status: 'completed', dueDate: '2027-01-01' },
        effectiveAttributes: {
          tasks: {
            ownership: 'created_by_me',
            editableFields: ['status', 'description']
          }
        }
      })
    ).toThrow('You are not permitted to edit field(s): dueDate');

    // Superuser bypasses both
    expect(() =>
      EffectivePermissionService.assertCanEditRecord({
        user: su,
        moduleKey: 'tasks',
        record: { createdBy: 'u-2' },
        payload: { dueDate: '2027-01-01' },
        effectiveAttributes: {
          tasks: {
            ownership: 'created_by_me',
            editableFields: ['status']
          }
        }
      })
    ).not.toThrow();
  });
});
