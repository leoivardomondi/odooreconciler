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
exports.PDF_RENDER_RESULT_MARKER = void 0;
exports.renderPdfWithPdfJsInProcess = renderPdfWithPdfJsInProcess;
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const DEFAULT_PDF_RENDER_SCALE = 1.25;
const DEFAULT_PDF_RENDER_MAX_PAGES = 2;
const DEFAULT_PDF_LOAD_TIMEOUT_MS = 15_000;
const DEFAULT_PDF_PAGE_RENDER_TIMEOUT_MS = 20_000;
const MAX_PDF_CANVAS_DIMENSION = 1800;
exports.PDF_RENDER_RESULT_MARKER = '__PDF_RENDER_RESULT__:';
function positiveNumberFromEnv(name, fallback, min, max) {
    const raw = Number(process.env[name] || fallback);
    const value = Number.isFinite(raw) && raw > 0 ? raw : fallback;
    return Math.min(Math.max(value, min), max ?? value);
}
async function withTimeout(promise, timeoutMs, message, onTimeout) {
    let timer = null;
    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    try {
                        onTimeout?.();
                    }
                    finally {
                        reject(new Error(message));
                    }
                }, timeoutMs);
            }),
        ]);
    }
    finally {
        if (timer)
            clearTimeout(timer);
    }
}
async function writeCrop(input) {
    const cropCanvas = input.canvasModule.createCanvas(input.width, input.height);
    const cropContext = cropCanvas.getContext('2d');
    cropContext.drawImage(input.canvas, input.x, input.y, input.width, input.height, 0, 0, input.width, input.height);
    await promises_1.default.writeFile(input.imagePath, await cropCanvas.encode('png'));
}
async function renderPdfWithPdfJsInProcess(params) {
    const warnings = [];
    let pdf = null;
    try {
        const canvasModule = await Promise.resolve().then(() => __importStar(require('@napi-rs/canvas')));
        const { ensurePdfjsGlobals } = await Promise.resolve().then(() => __importStar(require('../utils/polyfills')));
        ensurePdfjsGlobals(canvasModule);
        const pdfjs = await Promise.resolve().then(() => __importStar(require('pdfjs-dist/legacy/build/pdf.mjs')));
        const data = new Uint8Array(await promises_1.default.readFile(params.filePath));
        const loadTimeoutMs = positiveNumberFromEnv('PDF_RENDER_LOAD_TIMEOUT_MS', DEFAULT_PDF_LOAD_TIMEOUT_MS, 5_000);
        const documentTask = pdfjs.getDocument({
            data,
            disableWorker: true,
            isEvalSupported: false,
        });
        pdf = await withTimeout(documentTask.promise, loadTimeoutMs, `PDF.js document load timed out after ${loadTimeoutMs}ms.`, () => {
            if (typeof documentTask.destroy === 'function') {
                const destroyed = documentTask.destroy();
                if (destroyed && typeof destroyed.catch === 'function') {
                    void destroyed.catch(() => undefined);
                }
            }
        });
        const images = [];
        const maxPages = Math.min(pdf.numPages, Math.floor(positiveNumberFromEnv('PDF_RENDER_MAX_PAGES', DEFAULT_PDF_RENDER_MAX_PAGES, 1, 10)));
        if (pdf.numPages > maxPages) {
            warnings.push(`PDF rendering limited to first ${maxPages} of ${pdf.numPages} page(s).`);
        }
        for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
            const page = await pdf.getPage(pageNumber);
            const baseViewport = page.getViewport({ scale: 1 });
            const maxDim = Math.max(baseViewport.width || 1, baseViewport.height || 1);
            const requestedScale = positiveNumberFromEnv('OCR_RENDER_SCALE', DEFAULT_PDF_RENDER_SCALE, 1, 2);
            const renderScale = Math.min(requestedScale, MAX_PDF_CANVAS_DIMENSION / maxDim);
            const viewport = page.getViewport({ scale: Math.max(0.25, renderScale) });
            const canvas = canvasModule.createCanvas(Math.max(1, Math.min(MAX_PDF_CANVAS_DIMENSION, Math.ceil(viewport.width))), Math.max(1, Math.min(MAX_PDF_CANVAS_DIMENSION, Math.ceil(viewport.height))));
            const context = canvas.getContext('2d');
            const renderTask = page.render({
                canvasContext: context,
                viewport,
                canvas,
            });
            try {
                const pageTimeoutMs = positiveNumberFromEnv('PDF_RENDER_PAGE_TIMEOUT_MS', DEFAULT_PDF_PAGE_RENDER_TIMEOUT_MS, 5_000);
                await withTimeout(renderTask.promise, pageTimeoutMs, `PDF.js page ${pageNumber} render timed out after ${pageTimeoutMs}ms.`, () => {
                    if (typeof renderTask.cancel === 'function') {
                        renderTask.cancel();
                    }
                });
            }
            catch (error) {
                warnings.push(error instanceof Error ? error.message : String(error));
                if (typeof page.cleanup === 'function') {
                    page.cleanup();
                }
                break;
            }
            const imagePath = path_1.default.join(params.tempDir, `${params.baseName}-page-${pageNumber}.jpg`);
            await promises_1.default.writeFile(imagePath, await canvas.encode('jpeg', 85));
            images.push({ pageNumber, imagePath });
            if (process.env.OCR_INCLUDE_CROPS === 'true') {
                const crops = [
                    {
                        suffix: 'header',
                        x: 0,
                        y: 0,
                        width: canvas.width,
                        height: Math.floor(canvas.height * 0.42),
                    },
                    {
                        suffix: 'items',
                        x: 0,
                        y: Math.floor(canvas.height * 0.32),
                        width: canvas.width,
                        height: Math.floor(canvas.height * 0.34),
                    },
                    {
                        suffix: 'totals',
                        x: Math.floor(canvas.width * 0.58),
                        y: Math.floor(canvas.height * 0.56),
                        width: Math.floor(canvas.width * 0.42),
                        height: Math.floor(canvas.height * 0.24),
                    },
                ];
                for (const crop of crops) {
                    const cropPath = path_1.default.join(params.tempDir, `${params.baseName}-page-${pageNumber}-${crop.suffix}.png`);
                    await writeCrop({ canvas, canvasModule, imagePath: cropPath, ...crop });
                    images.push({ pageNumber, imagePath: cropPath });
                }
            }
            if (typeof page.cleanup === 'function') {
                page.cleanup();
            }
        }
        return { images, warnings };
    }
    catch (error) {
        warnings.push(`PDF rendering failed: ${error instanceof Error ? error.message : String(error)}`);
        return { images: [], warnings };
    }
    finally {
        if (pdf && typeof pdf.destroy === 'function') {
            await pdf.destroy().catch(() => undefined);
        }
    }
}
// Standalone child-process entry point
if (process.env.PDF_RENDER_WORKER_MODE === '1') {
    void (async () => {
        try {
            const rawArgs = process.argv[2] || '{}';
            const parsed = JSON.parse(rawArgs);
            const result = await renderPdfWithPdfJsInProcess(parsed);
            process.stdout.write(`\n${exports.PDF_RENDER_RESULT_MARKER}${JSON.stringify(result)}\n`);
            process.exit(0);
        }
        catch (err) {
            const fallback = {
                images: [],
                warnings: [`PDF render worker error: ${err instanceof Error ? err.message : String(err)}`],
            };
            process.stdout.write(`\n${exports.PDF_RENDER_RESULT_MARKER}${JSON.stringify(fallback)}\n`);
            process.exit(0);
        }
    })();
}
