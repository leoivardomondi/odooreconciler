"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderPdfToImages = renderPdfToImages;
const child_process_1 = require("child_process");
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const zlib_1 = __importDefault(require("zlib"));
const paths_1 = require("../utils/paths");
const renderPdfWorker_1 = require("./renderPdfWorker");
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff']);
const DEFAULT_PDF_WORKER_TIMEOUT_MS = 45_000;
async function ensureTempDir() {
    const tempDir = (0, paths_1.resolveProjectFile)(process.env.TEMP_DIR || 'tmp', 'tmp');
    await promises_1.default.mkdir(tempDir, { recursive: true });
    return tempDir;
}
function positiveNumberFromEnv(name, fallback, min, max) {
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
async function renderPdfInIsolatedChildProcess(params) {
    const ext = path_1.default.extname(__filename) || '.js';
    const workerPath = path_1.default.join(__dirname, `renderPdfWorker${ext}`);
    const timeoutMs = positiveNumberFromEnv('PDF_RENDER_WORKER_TIMEOUT_MS', DEFAULT_PDF_WORKER_TIMEOUT_MS, 10_000, 120_000);
    // Filter out debug/inspect flags that would conflict on a spawned child process
    const safeExecArgv = process.execArgv.filter((arg) => !/^--inspect/i.test(arg));
    return new Promise((resolve) => {
        let stdout = '';
        let stderr = '';
        let settled = false;
        let timedOut = false;
        const finish = (result) => {
            if (settled)
                return;
            settled = true;
            resolve(result);
        };
        const child = (0, child_process_1.spawn)(process.execPath, [...safeExecArgv, workerPath, JSON.stringify(params)], {
            env: {
                ...process.env,
                PDF_RENDER_WORKER_MODE: '1',
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const timer = setTimeout(() => {
            timedOut = true;
            try {
                child.kill('SIGKILL');
            }
            catch {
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
            if (timedOut)
                return;
            const markerIndex = stdout.lastIndexOf(renderPdfWorker_1.PDF_RENDER_RESULT_MARKER);
            if (markerIndex !== -1) {
                const jsonLine = stdout
                    .slice(markerIndex + renderPdfWorker_1.PDF_RENDER_RESULT_MARKER.length)
                    .split(/\r?\n/)[0]
                    .trim();
                try {
                    const parsed = JSON.parse(jsonLine);
                    finish({
                        images: Array.isArray(parsed.images) ? parsed.images : [],
                        warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
                    });
                    return;
                }
                catch {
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
async function extractEmbeddedJpegsFromPdf(buffer, tempDir, baseName) {
    const images = [];
    let searchOffset = 0;
    let pageNumber = 1;
    while (searchOffset < buffer.length) {
        const streamStart = buffer.indexOf(Buffer.from('stream'), searchOffset);
        if (streamStart === -1)
            break;
        let dataStart = streamStart + 6;
        while (dataStart < buffer.length && (buffer[dataStart] === 0x0d || buffer[dataStart] === 0x0a)) {
            dataStart += 1;
        }
        const streamEnd = buffer.indexOf(Buffer.from('endstream'), dataStart);
        if (streamEnd !== -1) {
            let candidateJpeg = null;
            // Case A: Raw embedded JPEG stream (FF D8 FF)
            if (dataStart + 3 < buffer.length &&
                buffer[dataStart] === 0xff &&
                buffer[dataStart + 1] === 0xd8 &&
                buffer[dataStart + 2] === 0xff) {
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
            }
            else if (
            // Case B: Flate-compressed JPEG stream (/Filter [ /FlateDecode /DCTDecode ]) starting with zlib header 0x78
            dataStart + 2 < buffer.length &&
                buffer[dataStart] === 0x78) {
                try {
                    const rawStream = buffer.subarray(dataStart, streamEnd);
                    const inflated = zlib_1.default.inflateSync(rawStream);
                    if (inflated.length > 40_000 &&
                        inflated[0] === 0xff &&
                        inflated[1] === 0xd8 &&
                        inflated[2] === 0xff) {
                        candidateJpeg = inflated;
                    }
                }
                catch {
                    // Non-fatal: not a zlib stream or inflate failed
                }
            }
            if (candidateJpeg && candidateJpeg.length > 40_000) {
                const imagePath = path_1.default.join(tempDir, `${baseName}-page-${pageNumber}.jpg`);
                await promises_1.default.writeFile(imagePath, candidateJpeg);
                images.push({ pageNumber, imagePath });
                pageNumber += 1;
            }
        }
        searchOffset = streamStart + 6;
    }
    return images;
}
async function renderPdfToImages(filePath) {
    const extension = path_1.default.extname(filePath).toLowerCase();
    if (IMAGE_EXTENSIONS.has(extension)) {
        return { images: [{ pageNumber: 1, imagePath: filePath }], warnings: [] };
    }
    const warnings = [];
    const tempDir = await ensureTempDir();
    const baseName = `${path_1.default.basename(filePath, extension)}-${Date.now()}`;
    // Step 1: For scanned PDFs (CamScanner, HP, Canon, mobile scanners), directly extract
    // embedded raw JPEGs. This is instantaneous (<10ms), preserves full scanner DPI,
    // and prevents heavy PDF.js canvas allocation crashes on huge bitmaps.
    try {
        const fileBuffer = await promises_1.default.readFile(filePath);
        const embeddedImages = await extractEmbeddedJpegsFromPdf(fileBuffer, tempDir, baseName);
        if (embeddedImages.length > 0) {
            return { images: embeddedImages, warnings };
        }
    }
    catch (extractError) {
        // Non-fatal: proceed to standard PDF.js canvas rendering
    }
    // Step 2: Render via PDF.js + @napi-rs/canvas inside an isolated child process so any
    // native canvas crash on malformed/eTIMS PDFs cannot kill the Express/Scheduler server.
    const useInProcess = process.env.PDF_RENDER_IN_PROCESS === 'true';
    const rendered = useInProcess
        ? await (0, renderPdfWorker_1.renderPdfWithPdfJsInProcess)({ filePath, tempDir, baseName })
        : await renderPdfInIsolatedChildProcess({ filePath, tempDir, baseName });
    return {
        images: rendered.images,
        warnings: [...warnings, ...rendered.warnings],
    };
}
