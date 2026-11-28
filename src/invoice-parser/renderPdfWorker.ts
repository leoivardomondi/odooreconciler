import fs from 'fs/promises';
import path from 'path';

const DEFAULT_PDF_RENDER_SCALE = 1.25;
const DEFAULT_PDF_RENDER_MAX_PAGES = 2;
const DEFAULT_PDF_LOAD_TIMEOUT_MS = 15_000;
const DEFAULT_PDF_PAGE_RENDER_TIMEOUT_MS = 20_000;
const MAX_PDF_CANVAS_DIMENSION = 1800;
export const PDF_RENDER_RESULT_MARKER = '__PDF_RENDER_RESULT__:';

export interface RenderedPageImage {
  pageNumber: number;
  imagePath: string;
}

function positiveNumberFromEnv(name: string, fallback: number, min: number, max?: number) {
  const raw = Number(process.env[name] || fallback);
  const value = Number.isFinite(raw) && raw > 0 ? raw : fallback;
  return Math.min(Math.max(value, min), max ?? value);
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
  onTimeout?: () => void,
): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          try {
            onTimeout?.();
          } finally {
            reject(new Error(message));
          }
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function writeCrop(input: {
  canvas: any;
  canvasModule: typeof import('@napi-rs/canvas');
  imagePath: string;
  x: number;
  y: number;
  width: number;
  height: number;
}) {
  const cropCanvas = input.canvasModule.createCanvas(input.width, input.height);
  const cropContext = cropCanvas.getContext('2d');
  cropContext.drawImage(input.canvas, input.x, input.y, input.width, input.height, 0, 0, input.width, input.height);
  await fs.writeFile(input.imagePath, await cropCanvas.encode('png'));
}

export async function renderPdfWithPdfJsInProcess(params: {
  filePath: string;
  tempDir: string;
  baseName: string;
}): Promise<{
  images: RenderedPageImage[];
  warnings: string[];
}> {
  const warnings: string[] = [];
  let pdf: any = null;
  try {
    const canvasModule = await import('@napi-rs/canvas');
    const { ensurePdfjsGlobals } = await import('../utils/polyfills');
    ensurePdfjsGlobals(canvasModule);

    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data = new Uint8Array(await fs.readFile(params.filePath));
    const loadTimeoutMs = positiveNumberFromEnv('PDF_RENDER_LOAD_TIMEOUT_MS', DEFAULT_PDF_LOAD_TIMEOUT_MS, 5_000);
    const documentTask = pdfjs.getDocument({
      data,
      disableWorker: true,
      isEvalSupported: false,
    } as unknown as Parameters<typeof pdfjs.getDocument>[0]);
    pdf = await withTimeout(
      documentTask.promise,
      loadTimeoutMs,
      `PDF.js document load timed out after ${loadTimeoutMs}ms.`,
      () => {
        if (typeof (documentTask as any).destroy === 'function') {
          const destroyed = (documentTask as any).destroy();
          if (destroyed && typeof destroyed.catch === 'function') {
            void destroyed.catch(() => undefined);
          }
        }
      },
    );

    const images: RenderedPageImage[] = [];
    const maxPages = Math.min(
      pdf.numPages,
      Math.floor(positiveNumberFromEnv('PDF_RENDER_MAX_PAGES', DEFAULT_PDF_RENDER_MAX_PAGES, 1, 10)),
    );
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
      const canvas = canvasModule.createCanvas(
        Math.max(1, Math.min(MAX_PDF_CANVAS_DIMENSION, Math.ceil(viewport.width))),
        Math.max(1, Math.min(MAX_PDF_CANVAS_DIMENSION, Math.ceil(viewport.height))),
      );
      const context = canvas.getContext('2d');

      const renderTask = page.render({
        canvasContext: context,
        viewport,
        canvas,
      } as unknown as Parameters<typeof page.render>[0]);
      try {
        const pageTimeoutMs = positiveNumberFromEnv(
          'PDF_RENDER_PAGE_TIMEOUT_MS',
          DEFAULT_PDF_PAGE_RENDER_TIMEOUT_MS,
          5_000,
        );
        await withTimeout(
          renderTask.promise,
          pageTimeoutMs,
          `PDF.js page ${pageNumber} render timed out after ${pageTimeoutMs}ms.`,
          () => {
            if (typeof (renderTask as any).cancel === 'function') {
              (renderTask as any).cancel();
            }
          },
        );
      } catch (error) {
        warnings.push(error instanceof Error ? error.message : String(error));
        if (typeof (page as any).cleanup === 'function') {
          (page as any).cleanup();
        }
        break;
      }

      const imagePath = path.join(params.tempDir, `${params.baseName}-page-${pageNumber}.jpg`);
      await fs.writeFile(imagePath, await canvas.encode('jpeg', 85));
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
          const cropPath = path.join(params.tempDir, `${params.baseName}-page-${pageNumber}-${crop.suffix}.png`);
          await writeCrop({ canvas, canvasModule, imagePath: cropPath, ...crop });
          images.push({ pageNumber, imagePath: cropPath });
        }
      }

      if (typeof (page as any).cleanup === 'function') {
        (page as any).cleanup();
      }
    }

    return { images, warnings };
  } catch (error) {
    warnings.push(`PDF rendering failed: ${error instanceof Error ? error.message : String(error)}`);
    return { images: [], warnings };
  } finally {
    if (pdf && typeof (pdf as any).destroy === 'function') {
      await (pdf as any).destroy().catch(() => undefined);
    }
  }
}

// Standalone child-process entry point
if (process.env.PDF_RENDER_WORKER_MODE === '1') {
  void (async () => {
    try {
      const rawArgs = process.argv[2] || '{}';
      const parsed = JSON.parse(rawArgs) as { filePath: string; tempDir: string; baseName: string };
      const result = await renderPdfWithPdfJsInProcess(parsed);
      process.stdout.write(`\n${PDF_RENDER_RESULT_MARKER}${JSON.stringify(result)}\n`);
      process.exit(0);
    } catch (err) {
      const fallback = {
        images: [],
        warnings: [`PDF render worker error: ${err instanceof Error ? err.message : String(err)}`],
      };
      process.stdout.write(`\n${PDF_RENDER_RESULT_MARKER}${JSON.stringify(fallback)}\n`);
      process.exit(0);
    }
  })();
}
