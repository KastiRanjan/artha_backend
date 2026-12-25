import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

@Injectable()
export class McpCryptoService {
  generateApiKeyId(): string {
    return `artha_mcp_${crypto.randomBytes(12).toString('hex')}`;
  }

  generateSecret(bytes = 32): string {
    return crypto.randomBytes(bytes).toString('base64url');
  }

  generateOAuthClientId(): string {
    return `artha_cli_${crypto.randomBytes(12).toString('hex')}`;
  }

  hashToken(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex');
  }

  hashSecret(secret: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  }

  verifySecret(secret: string, storedHash: string): boolean {
    if (!secret || !storedHash || !storedHash.includes(':')) {
      return false;
    }
    const [salt, keyHex] = storedHash.split(':');
    if (!salt || !keyHex) return false;
    const derived = crypto.scryptSync(secret, salt, 64);
    const storedBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== storedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(derived, storedBuf);
  }

  verifyPkce(
    codeVerifier: string | undefined,
    codeChallenge: string | null,
    method: string | null,
  ): boolean {
    if (!codeChallenge) {
      return true;
    }
    if (!codeVerifier) {
      return false;
    }
    if ((method || 'S256').toUpperCase() !== 'S256') {
      return false;
    }
    const computed = crypto
      .createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    const a = Buffer.from(computed);
    const b = Buffer.from(codeChallenge);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}
