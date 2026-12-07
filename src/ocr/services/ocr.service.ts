import {
  BadRequestException,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { In, Repository } from 'typeorm';
import { UserEntity } from 'src/auth/entity/user.entity';
import { Customer } from 'src/customers/entities/customer.entity';
import { CreateApiKeyDto } from '../dto/create-api-key.dto';
import { CreateBatchDto } from '../dto/create-batch.dto';
import { UpdateApiKeyDto } from '../dto/update-api-key.dto';
import { UpdateDocumentDto } from '../dto/update-document.dto';
import { OcrApiKey } from '../entities/ocr-api-key.entity';
import { OcrBatch, OcrBatchStatus } from '../entities/ocr-batch.entity';
import {
  OcrDocStatus,
  OcrDocType,
  OcrDocument
} from '../entities/ocr-document.entity';
import { validateOcrMath } from '../interfaces/ocr-extracted.interface';
import { KeyRotationService } from './key-rotation.service';
import { OcrCryptoService } from './ocr-crypto.service';
import { OcrWorkerService } from './ocr-worker.service';

@Injectable()
export class OcrService {
  constructor(
    @InjectRepository(OcrApiKey)
    private readonly apiKeyRepo: Repository<OcrApiKey>,
    @InjectRepository(OcrBatch)
    private readonly batchRepo: Repository<OcrBatch>,
    @InjectRepository(OcrDocument)
    private readonly docRepo: Repository<OcrDocument>,
    @InjectRepository(Customer)
    private readonly customerRepo: Repository<Customer>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    private readonly cryptoService: OcrCryptoService,
    private readonly keyRotationService: KeyRotationService,
    private readonly workerService: OcrWorkerService
  ) {}

  // ==================== API KEYS ====================

  private sanitizeApiKey(key: OcrApiKey) {
    return {
      id: key.id,
      label: key.label,
      ownerEmail: key.ownerEmail,
      maskedKey: key.maskedKey,
      isActive: key.isActive,
      rpmCooldownUntil: key.rpmCooldownUntil,
      rpdExhaustedDate: key.rpdExhaustedDate,
      totalRequests: key.totalRequests,
      lastError: key.lastError,
      modelQuotas: this.keyRotationService.getNormalizedModelQuotas(key),
      createdAt: key.createdAt,
      updatedAt: key.updatedAt
    };
  }

  async listApiKeys() {
    const keys = await this.apiKeyRepo.find({
      order: { createdAt: 'DESC' }
    });
    return keys.map((k) => this.sanitizeApiKey(k));
  }

  async createApiKey(dto: CreateApiKeyDto, userId?: string) {
    const trimmed = dto.apiKey.trim();
    const entity = this.apiKeyRepo.create({
      label: dto.label.trim(),
      ownerEmail: dto.ownerEmail?.trim() || null,
      encryptedKey: this.cryptoService.encrypt(trimmed),
      maskedKey: this.cryptoService.maskApiKey(trimmed),
      isActive: dto.isActive ?? true,
      createdBy: userId
    });
    const saved = await this.apiKeyRepo.save(entity);
    return this.sanitizeApiKey(saved);
  }

  async updateApiKey(id: string, dto: UpdateApiKeyDto, userId?: string) {
    const key = await this.apiKeyRepo.findOne({ where: { id } });
    if (!key) {
      throw new NotFoundException('OCR API key not found');
    }

    if (dto.label !== undefined) key.label = dto.label.trim();
    if (dto.ownerEmail !== undefined) {
      key.ownerEmail = dto.ownerEmail ? dto.ownerEmail.trim() : null;
    }
    if (dto.isActive !== undefined) key.isActive = dto.isActive;
    if (dto.apiKey && dto.apiKey.trim()) {
      const trimmed = dto.apiKey.trim();
      key.encryptedKey = this.cryptoService.encrypt(trimmed);
      key.maskedKey = this.cryptoService.maskApiKey(trimmed);
    }
    if (dto.resetCooldown) {
      key.rpmCooldownUntil = null;
      key.rpdExhaustedDate = null;
      key.lastError = null;
      key.modelUsage = null;
    }
    key.updatedBy = userId;

    const saved = await this.apiKeyRepo.save(key);
    return this.sanitizeApiKey(saved);
  }

  async deleteApiKey(id: string) {
    const key = await this.apiKeyRepo.findOne({ where: { id } });
    if (!key) {
      throw new NotFoundException('OCR API key not found');
    }
    await this.apiKeyRepo.delete(id);
    return { success: true };
  }

  // ==================== BATCHES ====================

  private async buildUserMap(
    rawIds: Array<string | null | undefined>
  ): Promise<Record<string, { id: string; name: string; avatar?: string | null }>> {
    const uniqueIds = Array.from(
      new Set(rawIds.filter((id): id is string => Boolean(id)))
    );
    if (uniqueIds.length === 0) return {};

    const users = await this.userRepo.find({
      where: { id: In(uniqueIds) },
      select: ['id', 'name', 'avatar']
    });

    const map: Record<string, { id: string; name: string; avatar?: string | null }> = {};
    for (const u of users) {
      map[u.id] = { id: u.id, name: u.name, avatar: u.avatar || null };
    }
    return map;
  }

  async listBatches() {
    const batches = await this.batchRepo.find({
      relations: ['documents', 'customer'],
      order: { createdAt: 'DESC' }
    });

    const userMap = await this.buildUserMap(batches.map((b) => b.createdBy));

    return batches.map((batch) => {
      const docs = batch.documents || [];
      return {
        id: batch.id,
        customerId: batch.customerId,
        customerName: batch.customer?.name || null,
        title: batch.title,
        companyName: batch.companyName,
        panVatNo: batch.panVatNo,
        status: batch.status,
        createdBy: batch.createdBy || null,
        createdByUser: batch.createdBy ? userMap[batch.createdBy] || null : null,
        createdAt: batch.createdAt,
        updatedAt: batch.updatedAt,
        counts: {
          total: docs.length,
          queued: docs.filter((d) => d.status === OcrDocStatus.QUEUED).length,
          processing: docs.filter((d) => d.status === OcrDocStatus.PROCESSING)
            .length,
          needsReview: docs.filter(
            (d) => d.status === OcrDocStatus.NEEDS_REVIEW
          ).length,
          verified: docs.filter((d) => d.status === OcrDocStatus.VERIFIED)
            .length,
          failed: docs.filter((d) => d.status === OcrDocStatus.FAILED).length
        }
      };
    });
  }

  async createBatch(dto: CreateBatchDto, userId?: string) {
    let companyName = dto.companyName.trim();
    let panVatNo = dto.panVatNo.trim();

    if (dto.customerId) {
      const customer = await this.customerRepo.findOne({
        where: { id: dto.customerId }
      });
      if (!customer) {
        throw new NotFoundException('Selected client not found');
      }
      if (!companyName) companyName = customer.name;
      if (!panVatNo) panVatNo = customer.panNo;
    }

    const batch = this.batchRepo.create({
      customerId: dto.customerId || null,
      title: dto.title?.trim() || null,
      companyName,
      panVatNo,
      status: OcrBatchStatus.QUEUED,
      createdBy: userId
    });

    return this.batchRepo.save(batch);
  }

  async getBatchById(id: string) {
    const batch = await this.batchRepo.findOne({
      where: { id },
      relations: ['documents', 'customer']
    });
    if (!batch) {
      throw new NotFoundException('OCR batch not found');
    }

    const orderedDocs = [...(batch.documents || [])].sort(
      (a, b) => a.pageNumber - b.pageNumber
    );

    const userMap = await this.buildUserMap([
      batch.createdBy,
      ...orderedDocs.map((d) =>
        d.verifiedBy || (d.status === OcrDocStatus.VERIFIED ? d.updatedBy : null)
      )
    ]);

    return {
      ...batch,
      createdByUser: batch.createdBy ? userMap[batch.createdBy] || null : null,
      documents: orderedDocs.map((d) => {
        const verifierId =
          d.verifiedBy || (d.status === OcrDocStatus.VERIFIED ? d.updatedBy : null);
        return {
          ...d,
          verifiedByUser: verifierId ? userMap[verifierId] || null : null
        };
      })
    };
  }

  async deleteBatch(id: string) {
    const batch = await this.batchRepo.findOne({
      where: { id },
      relations: ['documents']
    });
    if (!batch) {
      throw new NotFoundException('OCR batch not found');
    }

    for (const doc of batch.documents || []) {
      this.removeDiskFile(doc.imageUrl);
    }
    const batchDir = path.join(process.cwd(), 'public', 'document', 'ocr', id);
    if (fs.existsSync(batchDir)) {
      fs.rmSync(batchDir, { recursive: true, force: true });
    }

    await this.batchRepo.delete(id);
    return { success: true };
  }

  async retryFailedInBatch(id: string) {
    const batch = await this.batchRepo.findOne({ where: { id } });
    if (!batch) {
      throw new NotFoundException('OCR batch not found');
    }

    const result = await this.docRepo.update(
      { batchId: id, status: OcrDocStatus.FAILED },
      { status: OcrDocStatus.QUEUED, errorMessage: null }
    );

    await this.workerService.recalculateBatchStatus(id);
    this.workerService.triggerProcessing();

    return { requeued: result.affected || 0 };
  }

  // ==================== DOCUMENTS ====================

  async addDocumentsToBatch(
    batchId: string,
    files: Express.Multer.File[],
    userId?: string
  ) {
    const batch = await this.batchRepo.findOne({
      where: { id: batchId },
      relations: ['documents']
    });
    if (!batch) {
      throw new NotFoundException('OCR batch not found');
    }
    if (!files || files.length === 0) {
      throw new BadRequestException('No image files uploaded');
    }

    const existingMaxPage = (batch.documents || []).reduce(
      (max, d) => Math.max(max, d.pageNumber),
      0
    );

    const batchDir = path.join(
      process.cwd(),
      'public',
      'document',
      'ocr',
      batchId
    );
    if (!fs.existsSync(batchDir)) {
      fs.mkdirSync(batchDir, { recursive: true });
    }

    const createdDocs: OcrDocument[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const fileName = path.basename(file.path);
      const targetPath = path.join(batchDir, fileName);
      if (file.path !== targetPath && fs.existsSync(file.path)) {
        fs.renameSync(file.path, targetPath);
      }
      const imageUrl = `/document/ocr/${batchId}/${fileName}`;

      const doc = this.docRepo.create({
        batchId,
        pageNumber: existingMaxPage + i + 1,
        originalFilename: file.originalname,
        imageUrl,
        docType: OcrDocType.UNKNOWN,
        status: OcrDocStatus.QUEUED,
        mathValid: false,
        createdBy: userId
      });
      createdDocs.push(doc);
    }

    const saved = await this.docRepo.save(createdDocs);
    await this.workerService.recalculateBatchStatus(batchId);
    this.workerService.triggerProcessing();

    return saved;
  }

  async updateDocument(id: string, dto: UpdateDocumentDto, userId?: string) {
    const doc = await this.docRepo.findOne({ where: { id } });
    if (!doc) {
      throw new NotFoundException('OCR document not found');
    }

    if (dto.docType !== undefined) doc.docType = dto.docType;
    if (dto.verifiedJson !== undefined) doc.verifiedJson = dto.verifiedJson;
    if (dto.confidenceNotes !== undefined) {
      doc.confidenceNotes = dto.confidenceNotes;
    }

    if (dto.mathValid !== undefined) {
      doc.mathValid = dto.mathValid;
    } else if (dto.verifiedJson !== undefined || dto.docType !== undefined) {
      doc.mathValid = validateOcrMath(
        doc.docType,
        doc.verifiedJson || doc.extractedJson
      );
    }

    if (dto.status !== undefined) {
      doc.status = dto.status;
      if (dto.status === OcrDocStatus.VERIFIED) {
        doc.verifiedBy = userId || null;
        doc.verifiedAt = new Date();
      }
    }
    doc.updatedBy = userId;

    const saved = await this.docRepo.save(doc);
    await this.workerService.recalculateBatchStatus(doc.batchId);
    return saved;
  }

  async retryDocument(id: string) {
    const doc = await this.docRepo.findOne({ where: { id } });
    if (!doc) {
      throw new NotFoundException('OCR document not found');
    }

    doc.status = OcrDocStatus.QUEUED;
    doc.errorMessage = null;
    const saved = await this.docRepo.save(doc);

    await this.workerService.recalculateBatchStatus(doc.batchId);
    this.workerService.triggerProcessing();
    return saved;
  }

  async deleteDocument(id: string) {
    const doc = await this.docRepo.findOne({ where: { id } });
    if (!doc) {
      throw new NotFoundException('OCR document not found');
    }

    this.removeDiskFile(doc.imageUrl);
    await this.docRepo.delete(id);
    await this.workerService.recalculateBatchStatus(doc.batchId);
    return { success: true };
  }

  private removeDiskFile(imageUrl?: string | null) {
    if (!imageUrl) return;
    try {
      const relative = imageUrl.replace(/^\/+/, '');
      const fullPath = path.join(process.cwd(), 'public', relative);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    } catch {
      // ignore cleanup failure
    }
  }
}
