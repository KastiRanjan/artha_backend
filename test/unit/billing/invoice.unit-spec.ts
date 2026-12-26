import { BadRequestException } from '@nestjs/common';
import { InvoiceService } from '../../../src/billing/invoice.service';

function makeRepo<T extends { id?: string }>() {
  const rows: T[] = [];
  let seq = 1;
  return {
    rows,
    create: (d: any) => ({ ...d }),
    save: async (e: any) => {
      if (Array.isArray(e)) {
        const saved = [];
        for (const item of e) saved.push(await (this as any)?.save?.(item));
        return e.map((item) => {
          if (!item.id) {
            item.id = `id-${seq++}`;
            rows.push(item);
          }
          return item;
        });
      }
      if (!e.id) {
        e.id = `id-${seq++}`;
        rows.push(e);
      } else {
        const idx = rows.findIndex((r) => r.id === e.id);
        if (idx >= 0) rows[idx] = e;
        else rows.push(e);
      }
      return e;
    },
    find: async () => [...rows],
    findOne: async (opts: any) =>
      rows.find((r: any) => r.id === opts?.where?.id) || null,
    count: async () => rows.length,
    remove: async (e: any) => {
      const idx = rows.findIndex((r) => r.id === e.id);
      if (idx >= 0) rows.splice(idx, 1);
    },
  };
}

describe('InvoiceService (VAT math, partial/full payments, aging buckets)', () => {
  it('computes subtotal, discount, 13% VAT, grandTotal, and handles partial -> paid transition', async () => {
    const invoiceRepo = makeRepo<any>();
    const lineItemRepo = makeRepo<any>();
    const paymentRepo = makeRepo<any>();
    const service = new InvoiceService(
      invoiceRepo as any,
      lineItemRepo as any,
      paymentRepo as any,
    );

    const created = await service.create(
      {
        customerName: 'Everest Traders',
        issueDate: '2026-12-01',
        dueDate: '2026-12-15',
        discount: 100,
        vatRate: 13,
        lineItems: [
          { description: 'Statutory Audit FY82/83', quantity: 1, rate: 1000 },
          { description: 'VAT Filing', quantity: 2, rate: 50 },
        ],
      },
      'super-1',
    );

    // subtotal = 1000 + 100 = 1100; taxable = 1100 - 100 = 1000; VAT = 130; grandTotal = 1130
    expect(created.subtotal).toBe(1100);
    expect(created.vatAmount).toBe(130);
    expect(created.grandTotal).toBe(1130);
    expect(created.status).toBe('issued');

    // Partial payment
    const partial = await service.recordPayment(created.id, {
      amount: 500,
      paymentDate: '2026-12-20',
      method: 'bank',
      referenceNo: 'TXN-001',
    });
    expect(partial.invoice.paidAmount).toBe(500);
    expect(partial.invoice.status).toBe('partial');

    // Summary reflects outstanding & overdue (dueDate 2026-12-15 < 2026-12-26)
    const summary = await service.getSummary();
    expect(summary.totalBilled).toBe(1130);
    expect(summary.totalCollected).toBe(500);
    expect(summary.totalOutstanding).toBe(630);
    expect(summary.overdueCount).toBe(1);
    expect(summary.aging.days0To30).toBe(630);

    // Overpayment rejected
    await expect(
      service.recordPayment(created.id, {
        amount: 700,
        paymentDate: '2026-12-21',
        method: 'cash',
      }),
    ).rejects.toThrow(BadRequestException);

    // Final payment marks paid
    const paid = await service.recordPayment(created.id, {
      amount: 630,
      paymentDate: '2026-12-21',
      method: 'esewa',
    });
    expect(paid.invoice.paidAmount).toBe(1130);
    expect(paid.invoice.status).toBe('paid');
  });
});
