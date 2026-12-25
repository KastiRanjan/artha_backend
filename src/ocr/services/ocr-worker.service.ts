import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Repository } from 'typeorm';
import { NotificationGateway } from 'src/notification/notification.gateway';
import { OcrBatch, OcrBatchStatus } from '../entities/ocr-batch.entity';
import { OcrDocStatus, OcrDocument } from '../entities/ocr-document.entity';
import { validateOcrMath } from '../interfaces/ocr-extracted.interface';
import { AllKeysCooldownError, GeminiOcrService } from './gemini-ocr.service';

@Injectable()
export class OcrWorkerService implements OnModuleInit {
  private readonly logger = new Logger(OcrWorkerService.name);
  private isProcessing = false;

  constructor(
    @InjectRepository(OcrDocument)
    private readonly docRepo: Repository<OcrDocument>,
    @InjectRepository(OcrBatch)
    private readonly batchRepo: Repository<OcrBatch>,
    private readonly geminiOcrService: GeminiOcrService,
    private readonly notificationGateway: NotificationGateway
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const result = await this.docRepo.update(
        { status: OcrDocStatus.PROCESSING },
        { status: OcrDocStatus.QUEUED }
      );
      if (result.affected && result.affected > 0) {
        this.logger.warn(
          `Recovered ${result.affected} orphaned OCR document(s) stuck in PROCESSING back to QUEUED`
        );
      }
    } catch (err) {
      this.logger.warn(`OCR startup recovery skipped: ${err?.message || err}`);
    }
  }

  private emitOcrUpdate(
    batchId: string,
    documentId?: string,
    status?: string
  ): void {
    this.notificationGateway.broadcast('ocr:update', {
      batchId,
      documentId,
      status
    });
  }

  private getDelayMs(): number {
    const val = parseInt(process.env.OCR_REQUEST_DELAY_MS || '4500', 10);
    return Number.isFinite(val) && val >= 0 ? val : 4500;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private resolveMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.png') return 'image/png';
    if (ext === '.webp') return 'image/webp';
    return 'image/jpeg';
  }

  @Interval(15000)
  async pollQueue(): Promise<void> {
    if (this.isProcessing) return;
    const queuedCount = await this.docRepo.count({
      where: { status: OcrDocStatus.QUEUED }
    });
    if (queuedCount > 0) {
      this.triggerProcessing();
    }
  }

  triggerProcessing(): void {
    if (this.isProcessing) {
      return;
    }
    this.processQueue().catch((err) => {
      this.logger.error(`OCR worker loop error: ${(err as Error).message}`);
    });
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      while (true) {
        const nextDoc = await this.docRepo.findOne({
          where: { status: OcrDocStatus.QUEUED },
          relations: ['batch'],
          order: { createdAt: 'ASC', pageNumber: 'ASC' }
        });

        if (!nextDoc) {
          break;
        }

        const shouldContinue = await this.processDocument(nextDoc);
        if (!shouldContinue) {
          break;
        }

        const delayMs = this.getDelayMs();
        if (delayMs > 0) {
          await this.sleep(delayMs);
        }
      }
    } finally {
      this.isProcessing = false;
    }
  }

  private async processDocument(doc: OcrDocument): Promise<boolean> {
    const batch = doc.batch;
    await this.docRepo.update(doc.id, {
      status: OcrDocStatus.PROCESSING,
      errorMessage: null
    });
    await this.batchRepo.update(doc.batchId, {
      status: OcrBatchStatus.PROCESSING
    });
    this.emitOcrUpdate(doc.batchId, doc.id, OcrDocStatus.PROCESSING);

    try {
      const rel = doc.imageUrl.replace(/^\/+/, '');
      const fullPath = path.join(process.cwd(), 'public', rel);
      if (!fs.existsSync(fullPath)) {
        throw new Error(`Image file not found on disk: ${rel}`);
      }

      const imageBase64 = fs.readFileSync(fullPath).toString('base64');
      const mimeType = this.resolveMimeType(fullPath);

      const result = await this.geminiOcrService.extractDocument({
        imageBase64,
        mimeType,
        companyName: batch?.companyName || '',
        panVatNo: batch?.panVatNo || ''
      });

      const mathValid = validateOcrMath(result.docType, result.extractedJson);

      await this.docRepo.update(doc.id, {
        docType: result.docType,
        status: OcrDocStatus.NEEDS_REVIEW,
        extractedJson: result.extractedJson,
        verifiedJson: result.extractedJson,
        mathValid,
        confidenceNotes: result.confidenceNotes || null,
        processedByKeyId: result.keyId,
        modelUsed: result.modelUsed,
        errorMessage: null
      });
      return true;
    } catch (err: any) {
      const msg = err?.message || String(err);
      if (err instanceof AllKeysCooldownError) {
        this.logger.warn(
          `Pausing OCR queue and re-queueing document ${doc.id}: ${msg}`
        );
        await this.docRepo.update(doc.id, {
          status: OcrDocStatus.QUEUED,
          errorMessage: null
        });
        return false;
      }
      this.logger.error(`Failed OCR for document ${doc.id}: ${msg}`);
      await this.docRepo.update(doc.id, {
        status: OcrDocStatus.FAILED,
        errorMessage: msg.slice(0, 1500)
      });
      return true;
    } finally {
      await this.recalculateBatchStatus(doc.batchId);
      this.emitOcrUpdate(doc.batchId, doc.id);
    }
  }

  async recalculateBatchStatus(batchId: string): Promise<void> {
    const docs = await this.docRepo.find({ where: { batchId } });
    if (docs.length === 0) {
      await this.batchRepo.update(batchId, { status: OcrBatchStatus.QUEUED });
      return;
    }

    const hasProcessing = docs.some(
      (d) => d.status === OcrDocStatus.PROCESSING
    );
    const hasQueued = docs.some((d) => d.status === OcrDocStatus.QUEUED);
    const hasFailed = docs.some((d) => d.status === OcrDocStatus.FAILED);

    let nextStatus = OcrBatchStatus.COMPLETED;
    if (hasProcessing) {
      nextStatus = OcrBatchStatus.PROCESSING;
    } else if (hasQueued) {
      nextStatus = OcrBatchStatus.QUEUED;
    } else if (hasFailed) {
      nextStatus = OcrBatchStatus.PARTIAL_FAILURE;
    }

    await this.batchRepo.update(batchId, { status: nextStatus });
  }
}
