import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as crypto from 'crypto';
import { PortalCredential } from './entities/portal-credential.entity';
import { Customer } from './entities/customer.entity';
import {
  CreatePortalCredentialDto,
  UpdatePortalCredentialDto,
} from './dto/portal-credential.dto';

const ENC_PREFIX = 'enc:v1:';

@Injectable()
export class PortalCredentialsService {
  private readonly encryptionKey: Buffer;

  constructor(
    @InjectRepository(PortalCredential)
    private portalCredentialRepository: Repository<PortalCredential>,
    @InjectRepository(Customer)
    private customerRepository: Repository<Customer>,
  ) {
    const rawKey =
      process.env.PORTAL_CREDENTIAL_KEY ||
      process.env.OCR_ENCRYPTION_KEY ||
      process.env.JWT_SECRET ||
      'artha-portal-dev-key';
    this.encryptionKey = crypto.createHash('sha256').update(rawKey).digest();
  }

  private encryptSecret(plainText?: string | null): string | null | undefined {
    if (!plainText || plainText.startsWith(ENC_PREFIX)) {
      return plainText;
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(
      'aes-256-gcm',
      this.encryptionKey,
      iv,
    );
    const encrypted = Buffer.concat([
      cipher.update(plainText, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return `${ENC_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  private decryptSecret(value?: string | null): string | null | undefined {
    if (!value || !value.startsWith(ENC_PREFIX)) {
      return value;
    }
    try {
      const payload = value.slice(ENC_PREFIX.length);
      const [ivHex, tagHex, dataHex] = payload.split(':');
      if (!ivHex || !tagHex || !dataHex) return value;
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.encryptionKey,
        Buffer.from(ivHex, 'hex'),
      );
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(dataHex, 'hex')),
        decipher.final(),
      ]);
      return decrypted.toString('utf8');
    } catch {
      return '[DECRYPTION_ERROR]';
    }
  }

  private decryptRecord<T extends PortalCredential>(record: T): T {
    if (record && typeof record.password === 'string') {
      record.password = this.decryptSecret(record.password) as string;
    }
    return record;
  }

  async create(
    customerId: string,
    createPortalCredentialDto: CreatePortalCredentialDto,
  ) {
    const customer = await this.customerRepository.findOne({
      where: { id: customerId },
    });

    if (!customer) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }

    const portalCredential = this.portalCredentialRepository.create({
      ...createPortalCredentialDto,
      password: this.encryptSecret(createPortalCredentialDto.password) as string,
    });
    portalCredential.customer = customer;

    const saved = await this.portalCredentialRepository.save(portalCredential);
    return this.decryptRecord(saved);
  }

  async findAll() {
    const records = await this.portalCredentialRepository.find({
      relations: ['customer'],
      order: { createdAt: 'DESC' },
    });
    return records.map((r) => this.decryptRecord(r));
  }

  async findAllByCustomer(customerId: string) {
    const customer = await this.customerRepository.findOne({
      where: { id: customerId },
    });

    if (!customer) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }

    const records = await this.portalCredentialRepository.find({
      where: { customer: { id: customerId } },
      order: { createdAt: 'DESC' },
    });
    return records.map((r) => this.decryptRecord(r));
  }

  async findOne(id: string) {
    const portalCredential = await this.portalCredentialRepository.findOne({
      where: { id },
      relations: ['customer'],
    });

    if (!portalCredential) {
      throw new NotFoundException(`Portal credential with ID ${id} not found`);
    }

    return this.decryptRecord(portalCredential);
  }

  async update(
    id: string,
    updatePortalCredentialDto: UpdatePortalCredentialDto,
  ) {
    const portalCredential = await this.portalCredentialRepository.findOne({
      where: { id },
      relations: ['customer'],
    });
    if (!portalCredential) {
      throw new NotFoundException(`Portal credential with ID ${id} not found`);
    }

    const updates: any = { ...updatePortalCredentialDto };
    if (updates.password !== undefined) {
      updates.password = this.encryptSecret(updates.password);
    }
    Object.assign(portalCredential, updates);
    const saved = await this.portalCredentialRepository.save(portalCredential);
    return this.decryptRecord(saved);
  }

  async remove(id: string) {
    const portalCredential = await this.portalCredentialRepository.findOne({
      where: { id },
    });
    if (!portalCredential) {
      throw new NotFoundException(`Portal credential with ID ${id} not found`);
    }
    await this.portalCredentialRepository.remove(portalCredential);
    return { id };
  }
}
