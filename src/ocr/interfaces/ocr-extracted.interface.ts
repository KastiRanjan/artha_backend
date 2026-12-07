import { OcrDocType } from '../entities/ocr-document.entity';

export interface OcrInvoiceItem {
  sn?: number;
  description: string;
  hs_code?: string;
  quantity: number;
  unit?: string;
  rate: number;
  amount: number;
}

export interface OcrInvoiceData {
  invoice_no?: string;
  date_bs?: string;
  date_ad?: string;
  seller_name?: string;
  seller_pan?: string;
  seller_address?: string;
  buyer_name?: string;
  buyer_pan?: string;
  buyer_address?: string;
  payment_mode?: string;
  items: OcrInvoiceItem[];
  subtotal: number;
  discount: number;
  taxable_amount: number;
  vat_amount: number;
  grand_total: number;
  narration?: string;
}

export interface OcrBankTransaction {
  date_bs?: string;
  date_ad?: string;
  particulars: string;
  cheque_ref_no?: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface OcrBankStatementData {
  bank_name?: string;
  account_number?: string;
  account_holder?: string;
  statement_from?: string;
  statement_to?: string;
  opening_balance?: number;
  closing_balance?: number;
  transactions: OcrBankTransaction[];
}

export interface OcrExtractionPayload {
  doc_type: OcrDocType;
  confidence_notes?: string;
  invoice?: OcrInvoiceData;
  bank_statement?: OcrBankStatementData;
}

const MATH_TOLERANCE = 0.5;

const num = (v: unknown): number => {
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Validates extracted invoice or bank statement arithmetic within 0.50 tolerance.
 */
export function validateOcrMath(
  docType: OcrDocType,
  data: Record<string, any> | null | undefined
): boolean {
  if (!data) return false;

  if (
    docType === OcrDocType.PURCHASE_INVOICE ||
    docType === OcrDocType.SALES_INVOICE
  ) {
    const items: OcrInvoiceItem[] = Array.isArray(data.items) ? data.items : [];
    for (const item of items) {
      const qty = num(item.quantity);
      const rate = num(item.rate);
      const amount = num(item.amount);
      if (Math.abs(qty * rate - amount) > MATH_TOLERANCE) {
        return false;
      }
    }

    const subtotal = num(data.subtotal);
    const discount = num(data.discount);
    const taxable = num(data.taxable_amount);
    const vat = num(data.vat_amount);
    const grandTotal = num(data.grand_total);

    if (items.length > 0) {
      const itemsSum = items.reduce((acc, it) => acc + num(it.amount), 0);
      if (Math.abs(itemsSum - subtotal) > MATH_TOLERANCE) {
        return false;
      }
    }

    if (Math.abs(subtotal - discount - taxable) > MATH_TOLERANCE) {
      return false;
    }

    if (vat > 0 && Math.abs(taxable * 0.13 - vat) > MATH_TOLERANCE) {
      return false;
    }

    if (Math.abs(taxable + vat - grandTotal) > MATH_TOLERANCE) {
      return false;
    }

    if (data.seller_pan && !/^\d{9}$/.test(String(data.seller_pan).trim())) {
      return false;
    }
    if (data.buyer_pan && !/^\d{9}$/.test(String(data.buyer_pan).trim())) {
      return false;
    }

    return true;
  }

  if (docType === OcrDocType.BANK_STATEMENT) {
    const txs: OcrBankTransaction[] = Array.isArray(data.transactions)
      ? data.transactions
      : [];
    if (txs.length === 0) return false;

    let prevBalance: number | null =
      data.opening_balance !== undefined && data.opening_balance !== null
        ? num(data.opening_balance)
        : null;

    for (let i = 0; i < txs.length; i++) {
      const tx = txs[i];
      const debit = num(tx.debit);
      const credit = num(tx.credit);
      const balance = num(tx.balance);

      if (prevBalance !== null) {
        const expected = prevBalance + credit - debit;
        if (Math.abs(expected - balance) > MATH_TOLERANCE) {
          return false;
        }
      }
      prevBalance = balance;
    }

    return true;
  }

  return false;
}
