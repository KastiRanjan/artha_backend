import { AsyncLocalStorage } from 'async_hooks';

export interface AuditContextData {
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

/**
 * Concurrency-safe request/execution context holder using Node AsyncLocalStorage.
 * Prevents concurrent HTTP and MCP requests from overwriting each other's actor/IP
 * inside TypeORM subscribers and audit log writes.
 */
export class AuditContext {
  private static readonly storage = new AsyncLocalStorage<AuditContextData>();
  private static fallback: AuditContextData = {
    userId: null,
    userName: null,
    userEmail: null,
    ipAddress: null,
    userAgent: null,
  };

  /**
   * Run a synchronous or async callback within an isolated audit context.
   */
  static run<T>(data: Partial<AuditContextData>, fn: () => T): T {
    const current = AuditContext.storage.getStore();
    const next: AuditContextData = {
      userId: data.userId ?? current?.userId ?? null,
      userName: data.userName ?? current?.userName ?? null,
      userEmail: data.userEmail ?? current?.userEmail ?? null,
      ipAddress: data.ipAddress ?? current?.ipAddress ?? null,
      userAgent: data.userAgent ?? current?.userAgent ?? null,
    };
    return AuditContext.storage.run(next, fn);
  }

  private static getStore(): AuditContextData {
    return AuditContext.storage.getStore() || AuditContext.fallback;
  }

  static setContext(
    userId: string | null,
    userName: string | null,
    ipAddress: string | null,
    userAgent: string | null,
    userEmail?: string | null,
  ): void {
    const next: AuditContextData = {
      userId,
      userName,
      userEmail: userEmail || null,
      ipAddress,
      userAgent,
    };
    if (AuditContext.storage.getStore()) {
      Object.assign(AuditContext.storage.getStore()!, next);
    } else {
      AuditContext.storage.enterWith(next);
    }
  }

  static updateUser(
    userId: string | null,
    userName: string | null,
    userEmail?: string | null,
  ): void {
    const store = AuditContext.storage.getStore();
    if (store) {
      if (userId) store.userId = userId;
      if (userName) store.userName = userName;
      if (userEmail) store.userEmail = userEmail;
    } else {
      AuditContext.storage.enterWith({
        userId: userId ?? null,
        userName: userName ?? null,
        userEmail: userEmail ?? null,
        ipAddress: null,
        userAgent: null,
      });
    }
  }

  static getUserId(): string | null {
    return AuditContext.getStore().userId;
  }

  static getUserName(): string | null {
    return AuditContext.getStore().userName;
  }

  static getUserEmail(): string | null {
    return AuditContext.getStore().userEmail;
  }

  static getIpAddress(): string | null {
    return AuditContext.getStore().ipAddress;
  }

  static getUserAgent(): string | null {
    return AuditContext.getStore().userAgent;
  }

  static clear(): void {
    const store = AuditContext.storage.getStore();
    if (store) {
      store.userId = null;
      store.userName = null;
      store.userEmail = null;
      store.ipAddress = null;
      store.userAgent = null;
    } else {
      AuditContext.fallback = {
        userId: null,
        userName: null,
        userEmail: null,
        ipAddress: null,
        userAgent: null,
      };
    }
  }
}
