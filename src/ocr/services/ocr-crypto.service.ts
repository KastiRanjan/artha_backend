import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

@Injectable()
export class OcrCryptoService {
  private readonly algorithm = 'aes-256-gcm';

  private getSecretKey(): Buffer {
    const rawSecret =
      process.env.OCR_ENCRYPTION_KEY ||
      process.env.JWT_SECRET ||
      'artha-ocr-default-secret-key';
    return crypto.createHash('sha256').update(rawSecret).digest();
  }

  encrypt(plainText: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(
      this.algorithm,
      this.getSecretKey(),
      iv
    );
    const encrypted = Buffer.concat([
      cipher.update(plainText, 'utf8'),
      cipher.final()
    ]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decrypt(cipherPayload: string): string {
    const parts = cipherPayload.split(':');
    if (parts.length !== 3) {
      throw new Error('Invalid encrypted API key format');
    }
    const [ivHex, authTagHex, encryptedHex] = parts;
    const decipher = crypto.createDecipheriv(
      this.algorithm,
      this.getSecretKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encryptedHex, 'hex')),
      decipher.final()
    ]);
    return decrypted.toString('utf8');
  }

  maskApiKey(rawKey: string): string {
    const trimmed = rawKey.trim();
    if (trimmed.length <= 8) {
      return '****';
    }
    return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
  }
}
