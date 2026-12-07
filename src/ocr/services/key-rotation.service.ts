import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OcrApiKey } from '../entities/ocr-api-key.entity';
import { OcrCryptoService } from './ocr-crypto.service';

export interface AcquiredKey {
  keyEntity: OcrApiKey;
  apiKey: string;
}

@Injectable()
export class KeyRotationService {
  private readonly logger = new Logger(KeyRotationService.name);

  constructor(
    @InjectRepository(OcrApiKey)
    private readonly apiKeyRepo: Repository<OcrApiKey>,
    private readonly cryptoService: OcrCryptoService
  ) {}

  /**
   * Google Gemini API daily (RPD) quotas reset at midnight Pacific time.
   */
  private getPacificDateString(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }

  async acquireKey(excludeKeyIds: string[] = []): Promise<AcquiredKey | null> {
    const now = new Date();
    const todayPT = this.getPacificDateString();

    const qb = this.apiKeyRepo
      .createQueryBuilder('k')
      .where('k.isActive = :isActive', { isActive: true })
      .andWhere('(k.rpmCooldownUntil IS NULL OR k.rpmCooldownUntil <= :now)', {
        now
      })
      .andWhere('(k.rpdExhaustedDate IS NULL OR k.rpdExhaustedDate < :today)', {
        today: todayPT
      })
      .orderBy('k.totalRequests', 'ASC')
      .addOrderBy('k.updatedAt', 'ASC');

    if (excludeKeyIds.length > 0) {
      qb.andWhere('k.id NOT IN (:...excludeKeyIds)', { excludeKeyIds });
    }

    const candidates = await qb.getMany();
    for (const candidate of candidates) {
      try {
        const apiKey = this.cryptoService.decrypt(candidate.encryptedKey);
        return { keyEntity: candidate, apiKey };
      } catch (err) {
        this.logger.error(
          `Failed to decrypt API key ${candidate.id}: ${(err as Error).message}`
        );
        await this.markError(
          candidate.id,
          `Decryption error: ${(err as Error).message}`
        );
      }
    }

    return null;
  }

  /**
   * Returns true if there is at least one active key that is NOT daily-exhausted
   * (even if it is currently in a temporary RPM cooldown).
   */
  async hasRecoverableKeys(): Promise<boolean> {
    const todayPT = this.getPacificDateString();
    const count = await this.apiKeyRepo
      .createQueryBuilder('k')
      .where('k.isActive = :isActive', { isActive: true })
      .andWhere('(k.rpdExhaustedDate IS NULL OR k.rpdExhaustedDate < :today)', {
        today: todayPT
      })
      .getCount();
    return count > 0;
  }

  async markSuccess(keyId: string): Promise<void> {
    await this.apiKeyRepo
      .createQueryBuilder()
      .update(OcrApiKey)
      .set({
        totalRequests: () => '"totalRequests" + 1',
        lastError: null
      })
      .where('id = :id', { id: keyId })
      .execute();
  }

  private parseRetryDelayMs(errorMessage: string): number {
    const match = errorMessage.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s/i);
    if (match) {
      const sec = Math.ceil(parseFloat(match[1])) + 2;
      return Math.min(120_000, Math.max(15_000, sec * 1000));
    }
    return 65_000;
  }

  async markRateLimited(keyId: string, errorMessage: string): Promise<void> {
    const lower = errorMessage.toLowerCase();
    const isDailyExhausted =
      lower.includes('per day') ||
      lower.includes('perday') ||
      lower.includes('daily') ||
      lower.includes('rpd') ||
      (lower.includes('quota') && lower.includes('day'));

    const updatePayload: Partial<OcrApiKey> = {
      lastError: errorMessage.slice(0, 1000)
    };

    if (isDailyExhausted) {
      updatePayload.rpdExhaustedDate = this.getPacificDateString();
      this.logger.warn(`API key ${keyId} marked RPD exhausted for today (PT).`);
    } else {
      const delayMs = this.parseRetryDelayMs(errorMessage);
      updatePayload.rpmCooldownUntil = new Date(Date.now() + delayMs);
      this.logger.warn(
        `API key ${keyId} placed on ${Math.round(delayMs / 1000)}s RPM cooldown.`
      );
    }

    await this.apiKeyRepo.update(keyId, updatePayload);
  }

  async markInvalidOrDenied(keyId: string, errorMessage: string): Promise<void> {
    this.logger.error(
      `API key ${keyId} rejected by Google API; disabling key: ${errorMessage.slice(0, 200)}`
    );
    await this.apiKeyRepo.update(keyId, {
      isActive: false,
      lastError: errorMessage.slice(0, 1000)
    });
  }

  async markError(keyId: string, errorMessage: string): Promise<void> {
    await this.apiKeyRepo.update(keyId, {
      lastError: errorMessage.slice(0, 1000)
    });
  }

  async resetCooldowns(keyId: string): Promise<void> {
    await this.apiKeyRepo.update(keyId, {
      rpmCooldownUntil: null,
      rpdExhaustedDate: null,
      lastError: null
    });
  }
}
