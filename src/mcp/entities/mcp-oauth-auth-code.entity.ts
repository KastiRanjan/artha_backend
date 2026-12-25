import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'mcp_oauth_auth_codes' })
export class McpOAuthAuthCode {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true, length: 128 })
  codeHash: string;

  @Column({ length: 96 })
  clientId: string;

  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'text' })
  redirectUri: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  scopes: string[];

  @Column({ type: 'text', nullable: true })
  codeChallenge: string | null;

  @Column({ length: 16, nullable: true })
  codeChallengeMethod: string | null;

  @Column({ type: 'timestamp' })
  expiresAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  usedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}
