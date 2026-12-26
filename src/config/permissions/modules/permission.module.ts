import { MethodList, ModulesPayloadInterface } from '../types';

export const permissionModulePermissions: ModulesPayloadInterface[] = [
  {
    name: "Permission management",
    resource: "permission",
    hasSubmodules: false,
    permissions: [
      {
        name: "View all permission",
        route: [
          {
            path: "/permissions",
            method: MethodList.GET
          }
        ]
      },
      {
        name: "Sync permission from config",
        route: [
          {
            path: "/permissions/sync",
            method: MethodList.POST
          }
        ]
      },
      {
        name: "View permission by id",
        route: [
          {
            path: "/permissions/:id",
            method: MethodList.GET
          }
        ]
      },
      {
        name: "Store new permission",
        route: [
          {
            path: "/permissions",
            method: MethodList.POST
          }
        ]
      },
      {
        name: "Update permission by id",
        route: [
          {
            path: "/permissions/:id",
            method: MethodList.PUT
          }
        ]
      },
      {
        name: "Delete permission by id",
        route: [
          {
            path: "/permissions/:id",
            method: MethodList.DELETE
          }
        ]
      },
      {
        name: "View user permission overrides and attributes",
        route: [
          {
            path: "/permissions/users/:userId",
            method: MethodList.GET
          }
        ]
      },
      {
        name: "Update user permission overrides and attributes",
        route: [
          {
            path: "/permissions/users/:userId",
            method: MethodList.PUT
          }
        ]
      },
      {
        name: "Reset user permission overrides and attributes",
        route: [
          {
            path: "/permissions/users/:userId",
            method: MethodList.DELETE
          }
        ]
      },
      {
        name: "View role module attributes",
        route: [
          {
            path: "/permissions/roles/:roleId/attributes",
            method: MethodList.GET
          }
        ]
      },
      {
        name: "Update role module attributes",
        route: [
          {
            path: "/permissions/roles/:roleId/attributes",
            method: MethodList.PUT
          }
        ]
      },
      {
        name: "View permission audit logs",
        route: [
          {
            path: "/permissions/audit-logs",
            method: MethodList.GET
          }
        ]
      }
    ]
  }
];
