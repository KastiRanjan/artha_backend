import { ConnectionOptions } from 'typeorm';
import * as dotenv from 'dotenv';
import { AuditLogSubscriber } from '../audit-log/audit-log.subscriber';
import { isAuditLogEnabled } from '../audit-log/audit-log.config';

dotenv.config();

const dbName =
  process.env.DB_DATABASE_NAME || process.env.DB_NAME || 'arthalive';
const isProd = process.env.NODE_ENV === 'production';
const isSafeTestDb =
  process.env.NODE_ENV === 'test' && dbName.toLowerCase().includes('test');

if (isProd && !process.env.DB_PASSWORD) {
  throw new Error('DB_PASSWORD environment variable must be set in production');
}

const ormConfig: ConnectionOptions = {
  type: 'postgres',
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT, 10) || 5432,
  username: process.env.DB_USERNAME || 'postgres',
  password: process.env.DB_PASSWORD || (isProd ? '' : 'admin'),
  database: dbName,
  migrationsTransactionMode: 'each',
  entities: [__dirname + '/../**/*.entity.{js,ts}'],
  // Only register the audit log subscriber if explicitly enabled via env
  subscribers: isAuditLogEnabled() ? [AuditLogSubscriber] : [],
  logging: false,
  synchronize:
    process.env.DB_SYNCHRONIZE === 'true' ||
    (!isProd && process.env.DB_SYNCHRONIZE !== 'false'),
  migrationsRun: isSafeTestDb,
  dropSchema: isSafeTestDb,
  migrationsTableName: 'migrations',
  migrations: [__dirname + '/../database/migrations/**/*{.ts,.js}'],
  cli: {
    migrationsDir: 'src/database/migrations'
  },
  extra: {
    max: 30, // Increase connection pool size from 10 to 30 to prevent connection starvation under concurrent queries
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000
  }
};

export = ormConfig;
