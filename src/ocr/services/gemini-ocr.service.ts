import { Injectable, Logger } from '@nestjs/common';
import { GoogleGenAI, Type } from '@google/genai';
import { OcrDocType } from '../entities/ocr-document.entity';
import { OcrExtractionPayload } from '../interfaces/ocr-extracted.interface';
import { OCR_MODEL_CATALOG } from '../interfaces/ocr-models.constant';
import { KeyRotationService } from './key-rotation.service';

export class AllKeysCooldownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AllKeysCooldownError';
  }
}

export interface GeminiOcrResult {
  docType: OcrDocType;
  extractedJson: Record<string, any>;
  confidenceNotes: string;
  modelUsed: string;
  keyId: string;
}

const DEFAULT_MODEL_CHAIN = OCR_MODEL_CATALOG.map((m) => m.id);

const NEPALI_DIGIT_MAP: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9'
};

function normalizeNepaliDigits(value: string): string {
  return value.replace(/[०-९]/g, (ch) => NEPALI_DIGIT_MAP[ch] ?? ch);
}

function sanitizeJsonDigits<T>(input: T): T {
  if (typeof input === 'string') {
    return normalizeNepaliDigits(input) as unknown as T;
  }
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeJsonDigits(item)) as unknown as T;
  }
  if (input && typeof input === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(input as Record<string, any>)) {
      out[k] = sanitizeJsonDigits(v);
    }
    return out as T;
  }
  return input;
}

const OCR_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    doc_type: {
      type: Type.STRING,
      enum: ['PURCHASE_INVOICE', 'SALES_INVOICE', 'BANK_STATEMENT', 'UNKNOWN']
    },
    confidence_notes: { type: Type.STRING },
    invoice: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        invoice_no: { type: Type.STRING },
        date_bs: { type: Type.STRING },
        date_ad: { type: Type.STRING },
        seller_name: { type: Type.STRING },
        seller_pan: { type: Type.STRING },
        seller_address: { type: Type.STRING },
        buyer_name: { type: Type.STRING },
        buyer_pan: { type: Type.STRING },
        buyer_address: { type: Type.STRING },
        payment_mode: { type: Type.STRING },
        subtotal: { type: Type.NUMBER },
        discount: { type: Type.NUMBER },
        taxable_amount: { type: Type.NUMBER },
        vat_amount: { type: Type.NUMBER },
        grand_total: { type: Type.NUMBER },
        narration: { type: Type.STRING },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              sn: { type: Type.NUMBER },
              description: { type: Type.STRING },
              hs_code: { type: Type.STRING },
              quantity: { type: Type.NUMBER },
              unit: { type: Type.STRING },
              rate: { type: Type.NUMBER },
              amount: { type: Type.NUMBER }
            },
            required: ['description', 'quantity', 'rate', 'amount']
          }
        }
      }
    },
    bank_statement: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        bank_name: { type: Type.STRING },
        account_number: { type: Type.STRING },
        account_holder: { type: Type.STRING },
        statement_from: { type: Type.STRING },
        statement_to: { type: Type.STRING },
        opening_balance: { type: Type.NUMBER },
        closing_balance: { type: Type.NUMBER },
        transactions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              date_bs: { type: Type.STRING },
              date_ad: { type: Type.STRING },
              particulars: { type: Type.STRING },
              cheque_ref_no: { type: Type.STRING },
              debit: { type: Type.NUMBER },
              credit: { type: Type.NUMBER },
              balance: { type: Type.NUMBER }
            },
            required: ['particulars', 'debit', 'credit', 'balance']
          }
        }
      }
    }
  },
  required: ['doc_type', 'confidence_notes']
};

@Injectable()
export class GeminiOcrService {
  private readonly logger = new Logger(GeminiOcrService.name);

  constructor(private readonly keyRotationService: KeyRotationService) {}

  private getModelChain(): string[] {
    const envModels = process.env.OCR_GEMINI_MODELS;
    if (envModels && envModels.trim().length > 0) {
      return envModels
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
    }
    return DEFAULT_MODEL_CHAIN;
  }

  private buildSystemPrompt(companyName: string, panVatNo: string): string {
    return [
      'You are an expert Nepali and English accounting OCR extraction engine for Nepal VAT/PAN invoices and bank statements.',
      `The client company for this batch is: "${companyName}" with PAN/VAT No: "${panVatNo}".`,
      'Rules:',
      '1. Read both printed English and handwritten/printed Nepali (Devanagari) text accurately.',
      '2. Convert ALL Nepali Devanagari numerals (०, १, २, ३, ४, ५, ६, ७, ८, ९) into standard Arabic digits (0-9) for all numbers, dates, PANs, invoice numbers, and amounts.',
      '3. Extract both BS (Bikram Sambat, e.g. 2082-04-15) and AD (Gregorian, e.g. 2025-07-31) dates if present on the document.',
      '4. Classification (doc_type):',
      `   - If this is a tax invoice / VAT bill / cash memo / purchase or sales bill, compare Seller PAN and Buyer PAN against Client PAN "${panVatNo}" (and names against "${companyName}"):`,
      '     * If the client is the BUYER (Client PAN matches Buyer PAN), set doc_type = "PURCHASE_INVOICE".',
      '     * If the client is the SELLER (Client PAN matches Seller PAN), set doc_type = "SALES_INVOICE".',
      '     * If neither PAN is legible, infer from the bill header/context or default to "PURCHASE_INVOICE" and note it in confidence_notes.',
      '   - If this is a bank statement / account ledger / passbook page, set doc_type = "BANK_STATEMENT".',
      '5. For invoices, populate the `invoice` object with all line items (`quantity`, `rate`, `amount`), `subtotal`, `discount`, `taxable_amount`, `vat_amount` (13% VAT if applicable, else 0), and `grand_total`. Use 0 for missing numeric fields.',
      '6. For bank statements, populate `bank_statement` with bank metadata and every transaction row (`debit`, `credit`, `balance`). Use 0 for empty debit or credit cells.',
      '7. In `confidence_notes`, briefly flag any blurry/handwritten fields, missing PANs, or potential arithmetic mismatches.',
      '8. Keep all string values concise, do not pad whitespace, and never repeat rows.'
    ].join('\n');
  }

  private isRateLimitError(message: string): boolean {
    const lower = message.toLowerCase();
    return (
      lower.includes('429') ||
      lower.includes('resource_exhausted') ||
      lower.includes('rate limit') ||
      lower.includes('quota')
    );
  }

  private isModelUnavailableError(message: string): boolean {
    const lower = message.toLowerCase();
    return (
      lower.includes('404') ||
      lower.includes('not_found') ||
      lower.includes('not found') ||
      lower.includes('not supported') ||
      lower.includes('invalid model')
    );
  }

  private isAuthOrPermissionError(message: string): boolean {
    const lower = message.toLowerCase();
    return (
      lower.includes('api_key_invalid') ||
      lower.includes('api key not valid') ||
      lower.includes('permission_denied') ||
      lower.includes('401') ||
      lower.includes('403')
    );
  }

  private isTransientError(message: string): boolean {
    const lower = message.toLowerCase();
    return (
      lower.includes('503') ||
      lower.includes('unavailable') ||
      lower.includes('500') ||
      lower.includes('internal') ||
      lower.includes('econnreset') ||
      lower.includes('etimedout') ||
      lower.includes('fetch failed') ||
      lower.includes('json') ||
      lower.includes('unexpected token') ||
      lower.includes('unterminated') ||
      lower.includes('empty response')
    );
  }

  async extractDocument(params: {
    imageBase64: string;
    mimeType: string;
    companyName: string;
    panVatNo: string;
  }): Promise<GeminiOcrResult> {
    const models = this.getModelChain();
    const triedKeyIds: string[] = [];
    let lastErrorMessage = 'No active Gemini API keys available.';

    // Rotate across available API keys
    while (true) {
      const acquired = await this.keyRotationService.acquireKey(triedKeyIds);
      if (!acquired) {
        const hasRecoverable = await this.keyRotationService.hasRecoverableKeys();
        if (hasRecoverable) {
          throw new AllKeysCooldownError(
            `All active Gemini API keys are in temporary RPM cooldown. Will auto-retry shortly. (${lastErrorMessage})`
          );
        }
        throw new Error(lastErrorMessage);
      }

      const { keyEntity, apiKey } = acquired;
      triedKeyIds.push(keyEntity.id);

      const ai = new GoogleGenAI({ apiKey });
      let rotateToNextKey = false;
      let rateLimitMsgForKey: string | null = null;
      const availableModels = this.keyRotationService.getAvailableModelsForKey(
        keyEntity,
        models
      );

      if (availableModels.length === 0) {
        await this.keyRotationService.markRateLimited(
          keyEntity.id,
          'All models on this key are currently rate-limited or daily-exhausted.'
        );
        continue;
      }

      for (const modelName of availableModels) {
        try {
          const isGemma = modelName.startsWith('gemma-');
          const systemPrompt = this.buildSystemPrompt(
            params.companyName,
            params.panVatNo
          );

          const response = await ai.models.generateContent({
            model: modelName,
            contents: [
              {
                inlineData: {
                  mimeType: params.mimeType,
                  data: params.imageBase64
                }
              },
              isGemma
                ? `${systemPrompt}\n\nReturn ONLY a single valid JSON object (no markdown fences) with keys: doc_type ("PURCHASE_INVOICE" | "SALES_INVOICE" | "BANK_STATEMENT" | "UNKNOWN"), confidence_notes (string), invoice (object or null), bank_statement (object or null).`
                : 'Extract all structured fields from this document image into the required JSON schema.'
            ],
            config: isGemma
              ? { temperature: 0.1 }
              : {
                  systemInstruction: systemPrompt,
                  responseMimeType: 'application/json',
                  responseSchema: OCR_RESPONSE_SCHEMA as any,
                  temperature: 0.1
                }
          });

          const rawText = response.text;
          if (!rawText) {
            throw new Error(`Empty response returned by ${modelName}`);
          }

          const cleanedText = rawText
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/```\s*$/, '')
            .trim();

          const parsed = sanitizeJsonDigits(
            JSON.parse(cleanedText) as OcrExtractionPayload
          );
          const docType =
            (parsed.doc_type as OcrDocType) || OcrDocType.UNKNOWN;

          const extractedJson =
            docType === OcrDocType.BANK_STATEMENT
              ? parsed.bank_statement || { transactions: [] }
              : parsed.invoice || { items: [] };

          await this.keyRotationService.markSuccess(keyEntity.id, modelName);

          return {
            docType,
            extractedJson,
            confidenceNotes: parsed.confidence_notes || '',
            modelUsed: modelName,
            keyId: keyEntity.id
          };
        } catch (err) {
          const msg = (err as Error)?.message || String(err);
          lastErrorMessage = msg;

          if (this.isModelUnavailableError(msg)) {
            this.logger.warn(
              `Model ${modelName} unavailable (${msg.slice(0, 120)}); trying next fallback model.`
            );
            continue;
          }

          if (this.isRateLimitError(msg)) {
            this.logger.warn(
              `Rate limit on ${modelName} for key ${keyEntity.label}; trying next fallback model on same key.`
            );
            await this.keyRotationService.markModelRateLimited(
              keyEntity.id,
              modelName,
              msg
            );
            rateLimitMsgForKey = msg;
            continue;
          }

          if (this.isAuthOrPermissionError(msg)) {
            await this.keyRotationService.markInvalidOrDenied(keyEntity.id, msg);
            rotateToNextKey = true;
            break;
          }

          if (this.isTransientError(msg)) {
            this.logger.warn(
              `Transient error on ${modelName} (${msg.slice(0, 120)}); trying next fallback model.`
            );
            continue;
          }

          await this.keyRotationService.markError(keyEntity.id, msg);
          throw new Error(`OCR extraction failed (${modelName}): ${msg}`);
        }
      }

      if (rateLimitMsgForKey && !rotateToNextKey) {
        await this.keyRotationService.markRateLimited(
          keyEntity.id,
          rateLimitMsgForKey
        );
        rotateToNextKey = true;
      }

      if (!rotateToNextKey) {
        throw new Error(
          `All configured Gemini models failed for key ${keyEntity.label}: ${lastErrorMessage}`
        );
      }
    }
  }
}
