import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BillingService } from './billing.service';
import { BillingController } from './billing.controller';
import { Billing } from './entities/billing.entity';
import { Invoice } from './entities/invoice.entity';
import { InvoiceLineItem } from './entities/invoice-line-item.entity';
import { PaymentReceipt } from './entities/payment-receipt.entity';
import { InvoiceService } from './invoice.service';
import { InvoiceController } from './invoice.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Billing, Invoice, InvoiceLineItem, PaymentReceipt]),
  ],
  // Register InvoiceController BEFORE BillingController so /billing/invoices
  // is not shadowed by BillingController's @Get(':id') route.
  controllers: [InvoiceController, BillingController],
  providers: [BillingService, InvoiceService],
  exports: [BillingService, InvoiceService],
})
export class BillingModule {}
