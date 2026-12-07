export interface OcrModelSpec {
  id: string;
  label: string;
  rpmLimit: number;
  rpdLimit: number;
}

export const OCR_MODEL_CATALOG: OcrModelSpec[] = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', rpmLimit: 5, rpdLimit: 20 },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', rpmLimit: 5, rpdLimit: 20 },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', rpmLimit: 5, rpdLimit: 20 },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash', rpmLimit: 5, rpdLimit: 20 },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', rpmLimit: 15, rpdLimit: 500 },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', rpmLimit: 15, rpdLimit: 500 },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', rpmLimit: 10, rpdLimit: 20 },
  { id: 'gemma-4-31b-it', label: 'Gemma 4 31B', rpmLimit: 30, rpdLimit: 14400 },
  { id: 'gemma-4-26b-a4b-it', label: 'Gemma 4 26B', rpmLimit: 30, rpdLimit: 14400 }
];
