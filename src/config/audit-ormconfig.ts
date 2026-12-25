import { ConnectionOptions } from 'typeorm';
import * as dotenv from 'dotenv';
import { AuditLog } from '../audit-log/entities/audit-log.model';
import { AccessLog } from '../audit-log/entities/access-log.model';
import { ErrorLog } from '../audit-log/entities/error-log.model';

dotenv.config();

/**
 * TypeORM connection config for the audit log database.
 *
 * This is a SEPARATE PostgreSQL database dedicated to storing audit trails.
 * Configure it via the AUDIT_DB_* environment variables in your .env file.
 *
 * The connection is named 'audit' so it doesn't conflict with the default connection.
 */
const isAuditProd = process.env.NODE_ENV === 'production';

const auditOrmConfig: ConnectionOptions = {
  name: 'audit',
  type: 'postgres',
  host: process.env.AUDIT_DB_HOST || process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.AUDIT_DB_PORT, 10) || parseInt(process.env.DB_PORT, 10) || 5432,
  username: process.env.AUDIT_DB_USERNAME || process.env.DB_USERNAME || 'postgres',
  password:
    process.env.AUDIT_DB_PASSWORD ||
    process.env.DB_PASSWORD ||
    (isAuditProd ? '' : 'admin'),
  database: process.env.AUDIT_DB_NAME || 'artha_audit',
  entities: [AuditLog, AccessLog, ErrorLog],
  logging: false,
  synchronize:
    process.env.AUDIT_DB_SYNCHRONIZE === 'true' ||
    (!isAuditProd && process.env.AUDIT_DB_SYNCHRONIZE !== 'false'),
};

export = auditOrmConfig;
