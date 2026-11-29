"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.geminiVisionOcr = geminiVisionOcr;
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const geminiOAuthService_1 = require("../../services/geminiOAuthService");
const aiInvoiceExtractor_1 = require("../aiInvoiceExtractor");
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const GEMINI_OCR_PAGE_BUDGET_MS = 35_000;
const GEMINI_OCR_PER_ATTEMPT_TIMEOUT_MS = 20_000;
function mimeTypeForImage(imagePath) {
    const extension = path_1.default.extname(imagePath).toLowerCase();
    if (extension === '.jpg' || extension === '.jpeg')
        return 'image/jpeg';
    if (extension === '.webp')
        return 'image/webp';
    return 'image/png';
}
const DEPRECATED_GEMINI_OCR_MAP = {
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
function normalizeGeminiOcrModel(rawModel) {
    const trimmed = String(rawModel || '').trim().replace(/^models\//i, '');
    if (!trimmed || /^nvidia\//i.test(trimmed)) {
        return 'gemini-4-hydrogen';
    }
    return DEPRECATED_GEMINI_OCR_MAP[trimmed.toLowerCase()] || trimmed;
}
function buildGeminiOcrModelTryOrder(primaryModel) {
    const normalized = normalizeGeminiOcrModel(primaryModel);
    const fallbacks = normalized.endsWith('-lite')
        ? ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemma-4-31b-it']
        : ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemma-4-31b-it'];
    return [...new Set([normalized, ...fallbacks])];
}
async function geminiVisionOcr(imagePaths, ocrConfig, geminiApiKey, geminiOAuthConnected) {
    const warnings = [];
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
            const oauth = await (0, geminiOAuthService_1.getGeminiOAuthAccessToken)();
            accessToken = oauth.accessToken;
            projectId = oauth.projectId;
        }
        catch (err) {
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
    const baseUrl = configuredEndpoint && !/ai\.api\.nvidia\.com|\/cv\/nvidia\//i.test(configuredEndpoint)
        ? configuredEndpoint
        : GEMINI_BASE_URL;
    const primaryModel = normalizeGeminiOcrModel(ocrConfig?.model);
    const allModels = buildGeminiOcrModelTryOrder(primaryModel);
    const modelsToTry = allModels.filter((model) => !(0, aiInvoiceExtractor_1.isGeminiModelOnCooldown)(model));
    if (modelsToTry.length === 0) {
        return {
            pages: [],
            warnings: [
                `Google Gemini Vision OCR skipped: all configured Gemini models (${allModels.join(', ')}) are currently on quota/rate-limit cooldown.`,
            ],
        };
    }
    const pages = [];
    for (const image of imagePaths) {
        const pageDeadline = Date.now() + GEMINI_OCR_PAGE_BUDGET_MS;
        try {
            let buffer = await promises_1.default.readFile(image.imagePath);
            let mediaType = mimeTypeForImage(image.imagePath);
            if (buffer.length > 800_000) {
                try {
                    const canvasModule = await Promise.resolve().then(() => __importStar(require('@napi-rs/canvas')));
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
                }
                catch {
                    // Retain original buffer if canvas resize fails
                }
            }
            const base64 = buffer.toString('base64');
            let response = null;
            let payload = null;
            for (const model of modelsToTry) {
                if ((0, aiInvoiceExtractor_1.isGeminiModelOnCooldown)(model))
                    continue;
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
                }
                catch (fetchErr) {
                    response = null;
                    payload = null;
                    (0, aiInvoiceExtractor_1.recordGeminiModelCooldown)(model, 504, fetchErr instanceof Error ? fetchErr.message : String(fetchErr));
                    continue;
                }
                payload = await response.json().catch(() => null);
                if (response.ok)
                    break;
                const detail = payload?.error?.message || '';
                if ([404, 429, 503, 504].includes(response.status)) {
                    (0, aiInvoiceExtractor_1.recordGeminiModelCooldown)(model, response.status, detail);
                    continue;
                }
                break;
            }
            if (!response || !response.ok) {
                warnings.push(`Google Gemini Vision OCR failed on page ${image.pageNumber}: ${payload?.error?.message || `HTTP ${response?.status || '#'}`}`);
                continue;
            }
            const text = (payload?.candidates?.[0]?.content?.parts || [])
                .map((part) => (typeof part?.text === 'string' ? part.text : ''))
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
        }
        catch (err) {
            warnings.push(`Google Gemini Vision OCR error on page ${image.pageNumber}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    return { pages, warnings };
}
