import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Invoice, InvoiceStatus } from './entities/invoice.entity';
import { UserEntity } from 'src/auth/entity/user.entity';
import { EffectivePermissionService } from 'src/permission/services/effective-permission.service';
import { InvoiceLineItem } from './entities/invoice-line-item.entity';
import { PaymentReceipt } from './entities/payment-receipt.entity';
import {
  CreateInvoiceDto,
  RecordPaymentDto,
  UpdateInvoiceStatusDto,
} from './dto/invoice.dto';

const round2 = (val: number): number => Math.round((Number(val) || 0) * 100) / 100;

@Injectable()
export class InvoiceService {
  constructor(
    @InjectRepository(Invoice)
    private readonly invoiceRepo: Repository<Invoice>,
    @InjectRepository(InvoiceLineItem)
    private readonly lineItemRepo: Repository<InvoiceLineItem>,
    @InjectRepository(PaymentReceipt)
    private readonly paymentRepo: Repository<PaymentReceipt>,
  ) {}

  private computeEffectiveStatus(invoice: Invoice, todayStr: string): InvoiceStatus {
    if (invoice.status === 'cancelled' || invoice.status === 'draft') {
      return invoice.status;
    }
    const grandTotal = Number(invoice.grandTotal || 0);
    const paidAmount = Number(invoice.paidAmount || 0);
    if (paidAmount >= grandTotal && grandTotal > 0) {
      return 'paid';
    }
    if (invoice.dueDate && String(invoice.dueDate) < todayStr) {
      return 'overdue';
    }
    if (paidAmount > 0) {
      return 'partial';
    }
    return 'issued';
  }

  private async generateInvoiceNumber(): Promise<string> {
    const year = new Date().getFullYear();
    const count = await this.invoiceRepo.count();
    return `INV-${year}-${String(count + 1).padStart(4, '0')}`;
  }

  async findAll(filters?: { status?: string; customerId?: string }) {
    const rows = await this.invoiceRepo.find({
      relations: ['lineItems', 'payments'],
      order: { createdAt: 'DESC' },
    });
    const today = new Date().toISOString().slice(0, 10);
    const normalized = rows.map((inv) => ({
      ...inv,
      subtotal: round2(inv.subtotal),
      discount: round2(inv.discount),
      vatRate: round2(inv.vatRate),
      vatAmount: round2(inv.vatAmount),
      grandTotal: round2(inv.grandTotal),
      paidAmount: round2(inv.paidAmount),
      balanceDue: round2(Math.max(Number(inv.grandTotal) - Number(inv.paidAmount), 0)),
      status: this.computeEffectiveStatus(inv, today),
    }));

    return normalized.filter((inv) => {
      if (filters?.status && inv.status !== filters.status) return false;
      if (filters?.customerId && inv.customerId !== filters.customerId) return false;
      return true;
    });
  }

  async getSummary() {
    const invoices = await this.findAll();
    const todayMs = new Date(new Date().toISOString().slice(0, 10)).getTime();

    let totalBilled = 0;
    let totalCollected = 0;
    let totalOutstanding = 0;
    let overdueCount = 0;
    const aging = {
      current: 0,
      days0To30: 0,
      days31To60: 0,
      days61To90: 0,
      days90Plus: 0,
    };

    for (const inv of invoices) {
      if (inv.status === 'cancelled' || inv.status === 'draft') continue;
      totalBilled += inv.grandTotal;
      totalCollected += inv.paidAmount;
      totalOutstanding += inv.balanceDue;

      if (inv.balanceDue > 0) {
        const dueMs = new Date(inv.dueDate).getTime();
        const daysPastDue = Math.floor((todayMs - dueMs) / (1000 * 60 * 60 * 24));
        if (daysPastDue <= 0) {
          aging.current += inv.balanceDue;
        } else {
          overdueCount += 1;
          if (daysPastDue <= 30) aging.days0To30 += inv.balanceDue;
          else if (daysPastDue <= 60) aging.days31To60 += inv.balanceDue;
          else if (daysPastDue <= 90) aging.days61To90 += inv.balanceDue;
          else aging.days90Plus += inv.balanceDue;
        }
      }
    }

    return {
      invoiceCount: invoices.length,
      totalBilled: round2(totalBilled),
      totalCollected: round2(totalCollected),
      totalOutstanding: round2(totalOutstanding),
      overdueCount,
      aging: {
        current: round2(aging.current),
        days0To30: round2(aging.days0To30),
        days31To60: round2(aging.days31To60),
        days61To90: round2(aging.days61To90),
        days90Plus: round2(aging.days90Plus),
      },
    };
  }

  async create(dto: CreateInvoiceDto, createdById?: string) {
    const subtotal = round2(
      dto.lineItems.reduce(
        (sum, item) => sum + Number(item.quantity) * Number(item.rate),
        0,
      ),
    );
    const discount = round2(dto.discount ?? 0);
    if (discount > subtotal) {
      throw new BadRequestException('Discount cannot exceed subtotal');
    }
    const taxable = round2(subtotal - discount);
    const vatRate = round2(dto.vatRate ?? 13);
    const vatAmount = round2((taxable * vatRate) / 100);
    const grandTotal = round2(taxable + vatAmount);
    const invoiceNumber =
      dto.invoiceNumber?.trim() || (await this.generateInvoiceNumber());

    const run = async (manager: any) => {
      const inv = manager.create(Invoice, {
        invoiceNumber,
        billingId: dto.billingId || null,
        customerId: dto.customerId || null,
        customerName: dto.customerName || null,
        projectId: dto.projectId || null,
        projectName: dto.projectName || null,
        fiscalYear: dto.fiscalYear || null,
        issueDate: dto.issueDate,
        dueDate: dto.dueDate,
        subtotal,
        discount,
        vatRate,
        vatAmount,
        grandTotal,
        paidAmount: 0,
        status: dto.status || 'issued',
        notes: dto.notes || null,
        createdById: createdById || null,
      });
      const savedInvoice = await manager.save(Invoice, inv);
      const items = dto.lineItems.map((li) =>
        manager.create(InvoiceLineItem, {
          invoiceId: savedInvoice.id,
          description: li.description,
          quantity: round2(li.quantity),
          rate: round2(li.rate),
          amount: round2(Number(li.quantity) * Number(li.rate)),
        }),
      );
      savedInvoice.lineItems = await manager.save(InvoiceLineItem, items);
      savedInvoice.payments = [];
      return savedInvoice;
    };

    if (this.invoiceRepo.manager?.transaction) {
      return this.invoiceRepo.manager.transaction(run);
    }
    return run({
      create: (cls: any, data: any) =>
        cls === Invoice
          ? this.invoiceRepo.create(data)
          : this.lineItemRepo.create(data),
      save: (cls: any, entity: any) =>
        cls === Invoice
          ? this.invoiceRepo.save(entity)
          : this.lineItemRepo.save(entity),
    });
  }

  async recordPayment(
    invoiceId: string,
    dto: RecordPaymentDto,
    recordedById?: string,
  ) {
    const run = async (manager: any) => {
      const inv: Invoice = await manager.findOne(Invoice, {
        where: { id: invoiceId },
        relations: ['lineItems', 'payments'],
      });
      if (!inv) {
        throw new NotFoundException(`Invoice ${invoiceId} not found`);
      }
      if (inv.status === 'cancelled') {
        throw new BadRequestException('Cannot record payment on a cancelled invoice');
      }
      const newPaid = round2(Number(inv.paidAmount || 0) + Number(dto.amount));
      const grandTotal = round2(inv.grandTotal);
      if (newPaid > round2(grandTotal + 0.01)) {
        throw new BadRequestException('Payment exceeds remaining invoice balance');
      }

      const receipt = manager.create(PaymentReceipt, {
        invoiceId: inv.id,
        invoice: inv,
        amount: round2(dto.amount),
        paymentDate: dto.paymentDate,
        method: dto.method,
        referenceNo: dto.referenceNo || null,
        notes: dto.notes || null,
        recordedById: recordedById || null,
      });
      const savedReceipt = await manager.save(PaymentReceipt, receipt);

      const newStatus: InvoiceStatus = newPaid >= grandTotal ? 'paid' : 'partial';
      inv.paidAmount = newPaid;
      inv.status = newStatus;
      if (typeof manager.update === 'function') {
        await manager.update(Invoice, inv.id, {
          paidAmount: newPaid,
          status: newStatus,
        });
      } else {
        await manager.save(Invoice, inv);
      }
      return { invoice: inv, payment: savedReceipt };
    };

    if (this.invoiceRepo.manager?.transaction) {
      return this.invoiceRepo.manager.transaction(run);
    }
    return run({
      findOne: (_cls: any, opts: any) => this.invoiceRepo.findOne(opts),
      create: (cls: any, data: any) =>
        cls === PaymentReceipt
          ? this.paymentRepo.create(data)
          : this.invoiceRepo.create(data),
      save: (cls: any, entity: any) =>
        cls === PaymentReceipt
          ? this.paymentRepo.save(entity)
          : this.invoiceRepo.save(entity),
    });
  }

  async updateStatus(id: string, dto: UpdateInvoiceStatusDto, user?: UserEntity) {
    const inv = await this.invoiceRepo.findOne({ where: { id } });
    if (!inv) {
      throw new NotFoundException(`Invoice ${id} not found`);
    }
    if (user) {
      const effectiveAttributes =
        await EffectivePermissionService.loadEffectiveAttributesForUser(
          this.invoiceRepo.manager,
          user
        );
      EffectivePermissionService.assertCanEditRecord({
        user,
        moduleKey: 'billing',
        record: inv as any,
        payload: dto as any,
        effectiveAttributes
      });
    }
    if (inv.status === 'paid' && dto.status === 'cancelled') {
      throw new BadRequestException('Cannot cancel a paid invoice');
    }
    inv.status = dto.status;
    return this.invoiceRepo.save(inv);
  }

  async remove(id: string) {
    const inv = await this.invoiceRepo.findOne({ where: { id } });
    if (!inv) {
      throw new NotFoundException(`Invoice ${id} not found`);
    }
    if (inv.status !== 'draft') {
      throw new BadRequestException('Only draft invoices can be deleted');
    }
    await this.invoiceRepo.remove(inv);
    return { deleted: true, id };
  }
}
