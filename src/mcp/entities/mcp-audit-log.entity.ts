import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type McpAuditAuthType = 'api_key' | 'oauth';
export type McpAuditStatus = 'success' | 'error' | 'denied';

@Entity({ name: 'mcp_audit_logs' })
export class McpAuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 16 })
  authType: McpAuditAuthType;

  @Column({ length: 128 })
  actorId: string;

  @Column({ length: 160 })
  actorName: string;

  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ length: 80 })
  method: string;

  @Column({ length: 120, nullable: true })
  toolName: string | null;

  @Column({ type: 'jsonb', nullable: true })
  arguments: Record<string, any> | null;

  @Column({ length: 16 })
  status: McpAuditStatus;

  @Column({ type: 'text', nullable: true })
  errorMessage: string | null;

  @Column({ type: 'int', default: 0 })
  durationMs: number;

  @Column({ length: 64, nullable: true })
  ipAddress: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
