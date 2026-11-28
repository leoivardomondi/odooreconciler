import { spawn } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import zlib from 'zlib';
import { resolveProjectFile } from '../utils/paths';
import {
  PDF_RENDER_RESULT_MARKER,
  renderPdfWithPdfJsInProcess,
  type RenderedPageImage,
} from './renderPdfWorker';

export type { RenderedPageImage };

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff']);
const DEFAULT_PDF_WORKER_TIMEOUT_MS = 45_000;

async function ensureTempDir() {
  const tempDir = resolveProjectFile(process.env.TEMP_DIR || 'tmp', 'tmp');
  await fs.mkdir(tempDir, { recursive: true });
  return tempDir;
}

function positiveNumberFromEnv(name: string, fallback: number, min: number, max?: number) {
  const raw = Number(process.env[name] || fallback);
  const value = Number.isFinite(raw) && raw > 0 ? raw : fallback;
  return Math.min(Math.max(value, min), max ?? value);
}

/**
 * Runs PDF.js + @napi-rs/canvas page rendering inside a short-lived isolated child process.
 * Some PDFs (such as KRA eTIMS PDFs with 1-bit masks/QR codes) can trigger a native crash
 * inside @napi-rs/canvas that bypasses JS try/catch and kills the host Node process.
 * Running rendering in a child process guarantees the Express/Scheduler process stays alive
 * and gracefully falls back to extracted PDF text whenever native rendering aborts.
 */
async function renderPdfInIsolatedChildProcess(params: {
  filePath: string;
  tempDir: string;
  baseName: string;
}): Promise<{
  images: RenderedPageImage[];
  warnings: string[];
}> {
  const ext = path.extname(__filename) || '.js';
  const workerPath = path.join(__dirname, `renderPdfWorker${ext}`);
  const timeoutMs = positiveNumberFromEnv(
    'PDF_RENDER_WORKER_TIMEOUT_MS',
    DEFAULT_PDF_WORKER_TIMEOUT_MS,
    10_000,
    120_000,
  );

  // Filter out debug/inspect flags that would conflict on a spawned child process
  const safeExecArgv = process.execArgv.filter((arg) => !/^--inspect/i.test(arg));

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const finish = (result: { images: RenderedPageImage[]; warnings: string[] }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const child = spawn(
      process.execPath,
      [...safeExecArgv, workerPath, JSON.stringify(params)],
      {
        env: {
          ...process.env,
          PDF_RENDER_WORKER_MODE: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore kill error
      }
      finish({
        images: [],
        warnings: [`PDF rendering worker timed out after ${timeoutMs}ms; continuing with extracted PDF text.`],
      });
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (chunk) => {
      stdout += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 2000) {
        stderr += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      finish({
        images: [],
        warnings: [`PDF rendering worker could not start (${err.message}); continuing with extracted PDF text.`],
      });
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) return;

      const markerIndex = stdout.lastIndexOf(PDF_RENDER_RESULT_MARKER);
      if (markerIndex !== -1) {
        const jsonLine = stdout
          .slice(markerIndex + PDF_RENDER_RESULT_MARKER.length)
          .split(/\r?\n/)[0]
          .trim();
        try {
          const parsed = JSON.parse(jsonLine) as {
            images?: RenderedPageImage[];
            warnings?: string[];
          };
          finish({
            images: Array.isArray(parsed.images) ? parsed.images : [],
            warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
          });
          return;
        } catch {
          // Fall through to abnormal exit handling
        }
      }

      const reason = signal ? `signal ${signal}` : `exit code ${code ?? 'unknown'}`;
      const stderrNote = stderr.trim() ? ` (${stderr.trim().slice(0, 180)})` : '';
      finish({
        images: [],
        warnings: [
          `PDF page rendering exited abnormally (${reason})${stderrNote}; continuing safely with extracted PDF text.`,
        ],
      });
    });
  });
}

async function extractEmbeddedJpegsFromPdf(
  buffer: Buffer,
  tempDir: string,
  baseName: string,
): Promise<RenderedPageImage[]> {
  const images: RenderedPageImage[] = [];
  let searchOffset = 0;
  let pageNumber = 1;

  while (searchOffset < buffer.length) {
    const streamStart = buffer.indexOf(Buffer.from('stream'), searchOffset);
    if (streamStart === -1) break;

    let dataStart = streamStart + 6;
    while (dataStart < buffer.length && (buffer[dataStart] === 0x0d || buffer[dataStart] === 0x0a)) {
      dataStart += 1;
    }

    const streamEnd = buffer.indexOf(Buffer.from('endstream'), dataStart);
    if (streamEnd !== -1) {
      let candidateJpeg: Buffer | null = null;

      // Case A: Raw embedded JPEG stream (FF D8 FF)
      if (
        dataStart + 3 < buffer.length &&
        buffer[dataStart] === 0xff &&
        buffer[dataStart + 1] === 0xd8 &&
        buffer[dataStart + 2] === 0xff
      ) {
        let eoiIndex = -1;
        for (let i = streamEnd - 1; i >= dataStart; i -= 1) {
          if (buffer[i] === 0xff && buffer[i + 1] === 0xd9) {
            eoiIndex = i + 2;
            break;
          }
        }

        if (eoiIndex > dataStart) {
          candidateJpeg = buffer.subarray(dataStart, eoiIndex);
        }
      } else if (
        // Case B: Flate-compressed JPEG stream (/Filter [ /FlateDecode /DCTDecode ]) starting with zlib header 0x78
        dataStart + 2 < buffer.length &&
        buffer[dataStart] === 0x78
      ) {
        try {
          const rawStream = buffer.subarray(dataStart, streamEnd);
          const inflated = zlib.inflateSync(rawStream);
          if (
            inflated.length > 40_000 &&
            inflated[0] === 0xff &&
            inflated[1] === 0xd8 &&
            inflated[2] === 0xff
          ) {
            candidateJpeg = inflated;
          }
        } catch {
          // Non-fatal: not a zlib stream or inflate failed
        }
      }

      if (candidateJpeg && candidateJpeg.length > 40_000) {
        const imagePath = path.join(tempDir, `${baseName}-page-${pageNumber}.jpg`);
        await fs.writeFile(imagePath, candidateJpeg);
        images.push({ pageNumber, imagePath });
        pageNumber += 1;
      }
    }

    searchOffset = streamStart + 6;
  }

  return images;
}

export async function renderPdfToImages(filePath: string): Promise<{
  images: RenderedPageImage[];
  warnings: string[];
}> {
  const extension = path.extname(filePath).toLowerCase();
  if (IMAGE_EXTENSIONS.has(extension)) {
    return { images: [{ pageNumber: 1, imagePath: filePath }], warnings: [] };
  }

  const warnings: string[] = [];
  const tempDir = await ensureTempDir();
  const baseName = `${path.basename(filePath, extension)}-${Date.now()}`;

  // Step 1: For scanned PDFs (CamScanner, HP, Canon, mobile scanners), directly extract
  // embedded raw JPEGs. This is instantaneous (<10ms), preserves full scanner DPI,
  // and prevents heavy PDF.js canvas allocation crashes on huge bitmaps.
  try {
    const fileBuffer = await fs.readFile(filePath);
    const embeddedImages = await extractEmbeddedJpegsFromPdf(fileBuffer, tempDir, baseName);
    if (embeddedImages.length > 0) {
      return { images: embeddedImages, warnings };
    }
  } catch (extractError) {
    // Non-fatal: proceed to standard PDF.js canvas rendering
  }

  // Step 2: Render via PDF.js + @napi-rs/canvas inside an isolated child process so any
  // native canvas crash on malformed/eTIMS PDFs cannot kill the Express/Scheduler server.
  const useInProcess = process.env.PDF_RENDER_IN_PROCESS === 'true';
  const rendered = useInProcess
    ? await renderPdfWithPdfJsInProcess({ filePath, tempDir, baseName })
    : await renderPdfInIsolatedChildProcess({ filePath, tempDir, baseName });

  return {
    images: rendered.images,
    warnings: [...warnings, ...rendered.warnings],
  };
}
