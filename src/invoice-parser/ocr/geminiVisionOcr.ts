import fs from 'fs/promises';
import path from 'path';
import { AiInvoiceExtractionConfig, OcrPageResult } from '../types';
import { getGeminiOAuthAccessToken } from '../../services/geminiOAuthService';
import { isGeminiModelOnCooldown, recordGeminiModelCooldown } from '../aiInvoiceExtractor';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const GEMINI_OCR_PAGE_BUDGET_MS = 35_000;
const GEMINI_OCR_PER_ATTEMPT_TIMEOUT_MS = 20_000;

function mimeTypeForImage(imagePath: string) {
  const extension = path.extname(imagePath).toLowerCase();
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  if (extension === '.webp') return 'image/webp';
  return 'image/png';
}

const DEPRECATED_GEMINI_OCR_MAP: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-4-hydrogen',
  'gemini-2.5-pro': 'gemini-4-hydrogen',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash': 'gemini-4-hydrogen',
  'gemini-2.0-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-1.5-flash': 'gemini-4-hydrogen',
  'gemini-1.5-pro': 'gemini-4-hydrogen',
  'gemini-flash-latest': 'gemini-4-hydrogen',
  'gemini-3.8-flash-lite': 'gemini-3.5-flash-lite',
};

function normalizeGeminiOcrModel(rawModel?: string): string {
  const trimmed = String(rawModel || '').trim().replace(/^models\//i, '');
  if (!trimmed || /^nvidia\//i.test(trimmed)) {
    return 'gemini-4-hydrogen';
  }
  return DEPRECATED_GEMINI_OCR_MAP[trimmed.toLowerCase()] || trimmed;
}

function buildGeminiOcrModelTryOrder(primaryModel: string): string[] {
  const normalized = normalizeGeminiOcrModel(primaryModel);
  const fallbacks = normalized.endsWith('-lite')
    ? ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemma-4-31b-it']
    : ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemma-4-31b-it'];
  return [...new Set([normalized, ...fallbacks])];
}

export async function geminiVisionOcr(
  imagePaths: Array<{ pageNumber: number; imagePath: string }>,
  ocrConfig?: AiInvoiceExtractionConfig['ocr'],
  geminiApiKey?: string,
  geminiOAuthConnected?: boolean,
): Promise<{ pages: OcrPageResult[]; warnings: string[] }> {
  const warnings: string[] = [];

  if (process.env.DISABLE_GEMINI === 'true') {
    return {
      pages: [],
      warnings: ['Google Gemini Vision OCR is disabled (DISABLE_GEMINI=true).'],
    };
  }

  let accessToken = '';
  let projectId = '';
  const apiKey = (ocrConfig?.apiKey || geminiApiKey || process.env.GEMINI_API_KEY || '').trim();

  if (geminiOAuthConnected) {
    try {
      const oauth = await getGeminiOAuthAccessToken();
      accessToken = oauth.accessToken;
      projectId = oauth.projectId;
    } catch (err) {
      if (!apiKey) {
        return {
          pages: [],
          warnings: [`Google Gemini Vision OCR OAuth failed: ${err instanceof Error ? err.message : String(err)}`],
        };
      }
    }
  }

  if (!accessToken && !apiKey) {
    return {
      pages: [],
      warnings: ['Google Gemini Vision OCR skipped because no Gemini API key or OAuth connection is configured.'],
    };
  }

  const configuredEndpoint = String(ocrConfig?.endpoint || '').trim().replace(/\/+$/, '');
  const baseUrl =
    configuredEndpoint && !/ai\.api\.nvidia\.com|\/cv\/nvidia\//i.test(configuredEndpoint)
      ? configuredEndpoint
      : GEMINI_BASE_URL;
  const primaryModel = normalizeGeminiOcrModel(ocrConfig?.model);
  const allModels = buildGeminiOcrModelTryOrder(primaryModel);
  const modelsToTry = allModels.filter((model) => !isGeminiModelOnCooldown(model));
  if (modelsToTry.length === 0) {
    return {
      pages: [],
      warnings: [
        `Google Gemini Vision OCR skipped: all configured Gemini models (${allModels.join(', ')}) are currently on quota/rate-limit cooldown.`,
      ],
    };
  }

  const pages: OcrPageResult[] = [];

  for (const image of imagePaths) {
    const pageDeadline = Date.now() + GEMINI_OCR_PAGE_BUDGET_MS;
    try {
      let buffer: Buffer = await fs.readFile(image.imagePath);
      let mediaType = mimeTypeForImage(image.imagePath);
      if (buffer.length > 800_000) {
        try {
          const canvasModule = await import('@napi-rs/canvas');
          const img = await canvasModule.loadImage(buffer);
          const maxDim = 1800;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const targetW = Math.max(1, Math.round(img.width * scale));
          const targetH = Math.max(1, Math.round(img.height * scale));
          const canvas = canvasModule.createCanvas(targetW, targetH);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, targetW, targetH);
          buffer = Buffer.from(await canvas.encode('jpeg', 85));
          mediaType = 'image/jpeg';
        } catch {
          // Retain original buffer if canvas resize fails
        }
      }
      const base64 = buffer.toString('base64');

      let response: Response | null = null;
      let payload: any = null;

      for (const model of modelsToTry) {
        if (isGeminiModelOnCooldown(model)) continue;
        const remainingMs = pageDeadline - Date.now();
        if (remainingMs < 3_000) {
          warnings.push(`Google Gemini Vision OCR exceeded ${Math.round(GEMINI_OCR_PAGE_BUDGET_MS / 1000)}s budget on page ${image.pageNumber}.`);
          break;
        }
        const endpoint = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
        try {
          response = await fetch(endpoint, {
            method: 'POST',
            signal: AbortSignal.timeout(Math.min(GEMINI_OCR_PER_ATTEMPT_TIMEOUT_MS, remainingMs)),
            headers: {
              'Content-Type': 'application/json',
              ...(accessToken
                ? {
                    Authorization: `Bearer ${accessToken}`,
                    ...(projectId ? { 'x-goog-user-project': projectId } : {}),
                  }
                : { 'X-goog-api-key': apiKey }),
            },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: 'Transcribe all visible text from this invoice/receipt image line by line as plain text. Preserve numbers, dates, PINs, quantities, unit prices, and totals accurately. Do not add commentary.',
                    },
                    {
                      inline_data: {
                        mime_type: mediaType,
                        data: base64,
                      },
                    },
                  ],
                },
              ],
              generationConfig: {
                temperature: 0,
              },
            }),
          });
        } catch (fetchErr) {
          response = null;
          payload = null;
          recordGeminiModelCooldown(model, 504, fetchErr instanceof Error ? fetchErr.message : String(fetchErr));
          continue;
        }

        payload = await response.json().catch(() => null);
        if (response.ok) break;
        const detail = payload?.error?.message || '';
        if ([404, 429, 503, 504].includes(response.status)) {
          recordGeminiModelCooldown(model, response.status, detail);
          continue;
        }
        break;
      }

      if (!response || !response.ok) {
        warnings.push(
          `Google Gemini Vision OCR failed on page ${image.pageNumber}: ${
            payload?.error?.message || `HTTP ${response?.status || '#'}`
          }`,
        );
        continue;
      }

      const text = (payload?.candidates?.[0]?.content?.parts || [])
        .map((part: any) => (typeof part?.text === 'string' ? part.text : ''))
        .filter(Boolean)
        .join('\n')
        .trim();

      if (text) {
        pages.push({
          pageNumber: image.pageNumber,
          text,
          confidence: 0.9,
          imagePath: image.imagePath,
          engine: 'gemini_vision',
        });
      }
    } catch (err) {
      warnings.push(
        `Google Gemini Vision OCR error on page ${image.pageNumber}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  return { pages, warnings };
}
