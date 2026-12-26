export const MCP_SCOPES = [
  'projects:read',
  'projects:write',
  'tasks:read',
  'tasks:write',
  'templates:read',
  'clients:read',
  'worklogs:read',
  'leaves:read',
  'holidays:read',
  'rbac:read',
  'billing:read',
  'audit:read',
] as const;

export type McpScope = typeof MCP_SCOPES[number];

export interface McpScopeDefinition {
  scope: McpScope;
  label: string;
  description: string;
}

export const MCP_SCOPE_CATALOG: McpScopeDefinition[] = [
  {
    scope: 'projects:read',
    label: 'Read Projects',
    description: 'List and inspect projects, timelines, and assignments.',
  },
  {
    scope: 'projects:write',
    label: 'Create/Update Projects',
    description: 'Create new projects and update project metadata.',
  },
  {
    scope: 'tasks:read',
    label: 'Read Tasks',
    description: 'List tasks, subtasks, rankings, and verification status.',
  },
  {
    scope: 'tasks:write',
    label: 'Create/Update Tasks',
    description: 'Create tasks and update task statuses.',
  },
  {
    scope: 'templates:read',
    label: 'Read Task Templates',
    description: 'List task super groups, groups, and reusable templates.',
  },
  {
    scope: 'clients:read',
    label: 'Read Clients & History',
    description: 'List clients, profiles, and client history/timeline records.',
  },
  {
    scope: 'worklogs:read',
    label: 'Read Worklogs',
    description: 'Inspect user and project worklogs.',
  },
  {
    scope: 'leaves:read',
    label: 'Read Leave Summary',
    description: 'Inspect aggregated leave counts and recent requests.',
  },
  {
    scope: 'holidays:read',
    label: 'Read Holidays',
    description: 'List official company holidays.',
  },
  {
    scope: 'rbac:read',
    label: 'Read Roles & Permissions',
    description: 'Inspect role definitions and assigned permission counts.',
  },
  {
    scope: 'billing:read',
    label: 'Read Billing & Receivables',
    description: 'Inspect invoice totals, collections, outstanding balances, and aging buckets.',
  },
  {
    scope: 'audit:read',
    label: 'AI Self-Audit Access',
    description: 'Read redacted audit logs, MCP call logs, and system health.',
  },
];

export const MCP_SUPPORTED_GRANT_TYPES = [
  'authorization_code',
  'client_credentials',
  'refresh_token',
] as const;

export type McpGrantType = typeof MCP_SUPPORTED_GRANT_TYPES[number];
