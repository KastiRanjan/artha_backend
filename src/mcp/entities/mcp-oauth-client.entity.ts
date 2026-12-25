import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'mcp_oauth_clients' })
export class McpOAuthClient {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 120 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ unique: true, length: 96 })
  clientId: string;

  @Column({ type: 'text' })
  clientSecretHash: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  redirectUris: string[];

  @Column({ type: 'jsonb', default: () => "'[]'" })
  allowedScopes: string[];

  @Column({
    type: 'jsonb',
    default: () => "'[\"authorization_code\",\"client_credentials\",\"refresh_token\"]'",
  })
  grantTypes: string[];

  @Column({ default: true })
  isActive: boolean;

  @Column({ type: 'uuid', nullable: true })
  createdById: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
