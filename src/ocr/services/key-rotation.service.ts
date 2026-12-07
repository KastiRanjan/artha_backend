import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OcrApiKey, OcrModelUsageEntry } from '../entities/ocr-api-key.entity';
import { OCR_MODEL_CATALOG } from '../interfaces/ocr-models.constant';
import { OcrCryptoService } from './ocr-crypto.service';

export interface AcquiredKey {
  keyEntity: OcrApiKey;
  apiKey: string;
}

export interface OcrModelQuotaStatus {
  id: string;
  label: string;
  rpmLimit: number;
  rpdLimit: number;
  usedToday: number;
  remainingToday: number;
  rpdExhausted: boolean;
  rpmCooldownUntil: string | null;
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
  getPacificDateString(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }

  getNormalizedModelQuotas(key: OcrApiKey): OcrModelQuotaStatus[] {
    const todayPT = this.getPacificDateString();
    const nowMs = Date.now();
    const usageMap = key.modelUsage || {};

    return OCR_MODEL_CATALOG.map((spec) => {
      const entry = usageMap[spec.id];
      const isToday = entry && entry.date === todayPT;
      const usedToday = isToday ? entry.requestsToday || 0 : 0;
      const rpdExhausted = Boolean(isToday && entry.rpdExhausted);
      const cooldownIso =
        isToday &&
        entry.rpmCooldownUntil &&
        new Date(entry.rpmCooldownUntil).getTime() > nowMs
          ? entry.rpmCooldownUntil
          : null;

      const remainingToday = rpdExhausted
        ? 0
        : Math.max(0, spec.rpdLimit - usedToday);

      return {
        id: spec.id,
        label: spec.label,
        rpmLimit: spec.rpmLimit,
        rpdLimit: spec.rpdLimit,
        usedToday,
        remainingToday,
        rpdExhausted,
        rpmCooldownUntil: cooldownIso
      };
    });
  }

  getAvailableModelsForKey(key: OcrApiKey, models: string[]): string[] {
    const todayPT = this.getPacificDateString();
    const nowMs = Date.now();
    const usageMap = key.modelUsage || {};

    return models.filter((modelId) => {
      const entry = usageMap[modelId];
      if (!entry || entry.date !== todayPT) return true;
      if (entry.rpdExhausted) return false;
      if (
        entry.rpmCooldownUntil &&
        new Date(entry.rpmCooldownUntil).getTime() > nowMs
      ) {
        return false;
      }
      return true;
    });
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

  async markSuccess(keyId: string, modelName?: string): Promise<void> {
    const key = await this.apiKeyRepo.findOne({ where: { id: keyId } });
    if (!key) return;

    const todayPT = this.getPacificDateString();
    const usage: Record<string, OcrModelUsageEntry> = {
      ...(key.modelUsage || {})
    };

    if (modelName) {
      const prev = usage[modelName];
      const requestsToday =
        prev && prev.date === todayPT ? (prev.requestsToday || 0) + 1 : 1;
      usage[modelName] = {
        date: todayPT,
        requestsToday,
        rpmCooldownUntil: null,
        rpdExhausted: false
      };
    }

    await this.apiKeyRepo.update(keyId, {
      totalRequests: (key.totalRequests || 0) + 1,
      lastError: null,
      modelUsage: usage
    });
  }

  private parseRetryDelayMs(errorMessage: string): number {
    const match = errorMessage.match(
      /retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s/i
    );
    if (match) {
      const sec = Math.ceil(parseFloat(match[1])) + 2;
      return Math.min(120_000, Math.max(15_000, sec * 1000));
    }
    return 65_000;
  }

  private isDailyQuotaMessage(errorMessage: string): boolean {
    const lower = errorMessage.toLowerCase();
    return (
      lower.includes('per day') ||
      lower.includes('perday') ||
      lower.includes('daily') ||
      lower.includes('rpd') ||
      (lower.includes('quota') && lower.includes('day'))
    );
  }

  async markModelRateLimited(
    keyId: string,
    modelName: string,
    errorMessage: string
  ): Promise<void> {
    const key = await this.apiKeyRepo.findOne({ where: { id: keyId } });
    if (!key) return;

    const todayPT = this.getPacificDateString();
    const usage: Record<string, OcrModelUsageEntry> = {
      ...(key.modelUsage || {})
    };
    const prev = usage[modelName];
    const requestsToday =
      prev && prev.date === todayPT ? prev.requestsToday || 0 : 0;

    if (this.isDailyQuotaMessage(errorMessage)) {
      usage[modelName] = {
        date: todayPT,
        requestsToday,
        rpdExhausted: true,
        rpmCooldownUntil: null
      };
    } else {
      const delayMs = this.parseRetryDelayMs(errorMessage);
      usage[modelName] = {
        date: todayPT,
        requestsToday,
        rpdExhausted: prev?.date === todayPT ? Boolean(prev.rpdExhausted) : false,
        rpmCooldownUntil: new Date(Date.now() + delayMs).toISOString()
      };
    }

    await this.apiKeyRepo.update(keyId, {
      modelUsage: usage,
      lastError: errorMessage.slice(0, 1000)
    });
  }

  async markRateLimited(keyId: string, errorMessage: string): Promise<void> {
    const isDailyExhausted = this.isDailyQuotaMessage(errorMessage);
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
      lastError: null,
      modelUsage: null
    });
  }
}
