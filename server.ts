import './src/utils/polyfills';
import http from 'http';
import fs from 'fs';
import path from 'path';
import app from './app';
import { closeDatabase, ensureDatabase, getRuntimeDatabaseConfig } from './src/models/db';
import { env } from './src/utils/env';
import { logEvent } from './src/services/logService';
import { startSchedulerInterval, stopSchedulerInterval } from './src/services/schedulerService';
import { startEmailAutomationInterval } from './src/services/emailAutomationService';
import { startStockMirrorInterval } from './src/services/stockMirrorService';
import { startCustomerMirrorInterval } from './src/services/customerMirrorService';
import { startUserProfileSyncInterval } from './src/services/userProfileSyncService';
import { startShopFloorOperatorAccessSyncInterval } from './src/services/shopFloorOperatorAccessSyncService';
import { startBoardIntakeSyncInterval } from './src/services/boardIntakeSyncService';
import { startShopFloorPendingSyncInterval, stopShopFloorPendingSyncInterval } from './src/services/shopFloorPendingSyncService';
import { startMpesaExtractionJobWorker, stopMpesaExtractionJobWorker } from './src/services/mpesaExtractionJobService';
import { startInvoiceExtractionJobWorker, stopInvoiceExtractionJobWorker } from './src/services/invoiceExtractionJobService';
import { startPoBillManualJobWorker, stopPoBillManualJobWorker } from './src/services/poBillManualJobService';
import { startShopFloorValidationJobWorker, stopShopFloorValidationJobWorker } from './src/services/shopFloorValidationJobService';
import { startWeeklyShopFloorReportWarmup } from './src/services/weeklyShopFloorReportService';
import {
  startSaleOrderInvoicePaymentReminderInterval,
  stopSaleOrderInvoicePaymentReminderInterval,
} from './src/services/saleOrderInvoicePaymentReminderService';
import {
  startJobSummaryFastWatcherInterval,
  stopJobSummaryFastWatcherInterval,
} from './src/services/jobSummaryFastWatcherService';
import { markStartupFailed, markStartupReady, markStartupStep } from './src/services/startupState';
import { storageDirectoryPath } from './src/utils/paths';

type PhusionPassengerGlobal = {
  configure?: (options: { autoInstall?: boolean }) => void;
};

const configuredStartupStepTimeoutMs = Number(env.STARTUP_STEP_TIMEOUT_MS || 30000);
const configuredStartupDbRetryMs = Number(env.STARTUP_DB_RETRY_MS || 2000);
const MAX_STARTUP_LOG_BYTES = 10 * 1024 * 1024;
const STARTUP_STEP_TIMEOUT_MS =
  Number.isFinite(configuredStartupStepTimeoutMs) && configuredStartupStepTimeoutMs > 0
    ? configuredStartupStepTimeoutMs
    : 30000;
const STARTUP_DB_RETRY_MS =
  Number.isFinite(configuredStartupDbRetryMs) && configuredStartupDbRetryMs > 0
    ? configuredStartupDbRetryMs
    : 2000;

function writeStartupLog(message: string, error?: unknown) {
  try {
    fs.mkdirSync(storageDirectoryPath, { recursive: true });
    const startupLogPath = path.join(storageDirectoryPath, 'startup.log');
    if (fs.existsSync(startupLogPath) && fs.statSync(startupLogPath).size > MAX_STARTUP_LOG_BYTES) {
      fs.truncateSync(startupLogPath, 0);
    }
    const details =
      error instanceof Error
        ? `\n${error.stack || error.message}`
        : error
          ? `\n${typeof error === 'object' ? JSON.stringify(error) : String(error)}`
          : '';
    fs.appendFileSync(
      path.join(storageDirectoryPath, 'startup.log'),
      `[${new Date().toISOString()}] ${message}${details}\n`,
      'utf8',
    );
  } catch (logError) {
    console.warn('[startup] Could not write startup.log:', logError);
  }
}

async function withStartupTimeout<T>(label: string, operation: () => Promise<T>): Promise<T> {
  let timeoutHandle: NodeJS.Timeout | null = null;

  try {
    return await Promise.race([
      operation(),
      new Promise<T>((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error(`${label} did not finish within ${STARTUP_STEP_TIMEOUT_MS}ms.`));
        }, STARTUP_STEP_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

function getStartupDatabaseRetryMs(): number {
  return Number.isFinite(STARTUP_DB_RETRY_MS) && STARTUP_DB_RETRY_MS > 0
    ? STARTUP_DB_RETRY_MS
    : 2000;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function ensureDatabaseWithRetry(): Promise<void> {
  const retryMs = getStartupDatabaseRetryMs();
  const startedAt = Date.now();
  const deadline = startedAt + STARTUP_STEP_TIMEOUT_MS;
  let attempt = 0;
  let lastError: unknown = null;

  while (Date.now() < deadline) {
    attempt += 1;

    try {
      await ensureDatabase();
      if (attempt > 1) {
        writeStartupLog(`Database initialization succeeded on attempt ${attempt}.`);
      }
      return;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      const remainingMs = deadline - Date.now();

      if (remainingMs <= 0) {
        break;
      }

      console.warn(
        `[startup] Database initialization attempt ${attempt} failed; retrying in ${retryMs}ms:`,
        message,
      );
      writeStartupLog(
        `Database initialization attempt ${attempt} failed; retrying in ${retryMs}ms: ${message}`,
        error,
      );
      await wait(Math.min(retryMs, remainingMs));
    }
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError || 'unknown error');
  throw new Error(
    `Database initialization did not complete after ${Date.now() - startedAt}ms. Last error: ${detail}`,
    { cause: lastError },
  );
}

export async function startServer() {
  const dbConfig = getRuntimeDatabaseConfig();
  const phusionPassenger = (globalThis as typeof globalThis & {
    PhusionPassenger?: PhusionPassengerGlobal;
  }).PhusionPassenger;
  const isPassengerRuntime = typeof phusionPassenger !== 'undefined';

  if (isPassengerRuntime && typeof phusionPassenger.configure === 'function') {
    phusionPassenger.configure({ autoInstall: false });
  }

  console.log('[startup] Boot configuration', {
    nodeEnv: env.NODE_ENV,
    dbDriver: dbConfig.driver,
    mysqlHost: dbConfig.mysqlHost ? '[set]' : '[missing]',
    mysqlDatabase: dbConfig.mysqlDatabase ? '[set]' : '[missing]',
    sqlitePath: dbConfig.driver === 'sqlite' ? dbConfig.sqlitePath : '[not-used]',
    port: env.PORT,
    passengerRuntime: isPassengerRuntime,
  });
  writeStartupLog('Boot configuration loaded.', {
    nodeEnv: env.NODE_ENV,
    dbDriver: dbConfig.driver,
    mysqlHost: dbConfig.mysqlHost ? '[set]' : '[missing]',
    mysqlDatabase: dbConfig.mysqlDatabase ? '[set]' : '[missing]',
    passengerRuntime: isPassengerRuntime,
  });

  const port = Number(env.PORT || 3000);
  const listenTarget = isPassengerRuntime ? 'passenger' : port;
  const server = http.createServer(app);
  let shuttingDown = false;

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[shutdown] Received ${signal}; stopping workers and closing resources.`);
    writeStartupLog(`Shutdown requested by ${signal}.`);
    stopSchedulerInterval();
    stopMpesaExtractionJobWorker();
    stopInvoiceExtractionJobWorker();
    stopPoBillManualJobWorker();
    stopShopFloorValidationJobWorker();
    stopShopFloorPendingSyncInterval();
    stopSaleOrderInvoicePaymentReminderInterval();
    stopJobSummaryFastWatcherInterval();

    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    }).catch(() => undefined);
    await closeDatabase();
    process.exit(0);
  };

  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    const error = reason instanceof Error ? reason : new Error(String(reason));
    console.error('[runtime-error] Unhandled promise rejection:', error);
    writeStartupLog('Unhandled promise rejection.', error);
    void logEvent('error', 'Unhandled promise rejection', {
      errorName: error.name,
      errorMessage: error.message,
      stack: error.stack || null,
    }).catch((loggingError) => console.error('[runtime-error] Could not persist rejection:', loggingError));
  });

  process.on('uncaughtException', (error) => {
    console.error('[runtime-error] Uncaught exception:', error);
    writeStartupLog('Uncaught exception.', error);
    void logEvent('error', 'Uncaught exception', {
      errorName: error.name,
      errorMessage: error.message,
      stack: error.stack || null,
    }).catch((loggingError) => console.error('[runtime-error] Could not persist exception:', loggingError));
  });

  server.on('error', (error) => {
    console.error('[startup] HTTP server failed to start:', error);
  });

  server.listen(listenTarget, () => {
    writeStartupLog(`HTTP server listening on ${isPassengerRuntime ? 'Passenger socket' : port}.`);
    console.log(
      isPassengerRuntime
        ? 'Server listening on Passenger socket'
        : `Server listening on port ${port}`,
    );
  });

  void (async () => {
    const bootStartedAt = Date.now();
    try {
      markStartupStep('initializing database');
      writeStartupLog('Database initialization starting.');
      const dbInitStartedAt = Date.now();
      await withStartupTimeout('Database initialization', () => ensureDatabaseWithRetry());
      const dbInitMs = Date.now() - dbInitStartedAt;
      writeStartupLog(`Database initialization completed in ${dbInitMs}ms.`);
      startMpesaExtractionJobWorker();
      startInvoiceExtractionJobWorker();
      startPoBillManualJobWorker();
      startShopFloorValidationJobWorker();
      markStartupStep('initializing scheduler');
      await withStartupTimeout('Scheduler initialization', () => startSchedulerInterval());
      startEmailAutomationInterval();
      markStartupReady();
      const totalBootMs = Date.now() - bootStartedAt;
      console.log(`[startup] Application initialization completed successfully in ${totalBootMs}ms.`);
      writeStartupLog(`Application initialization completed successfully in ${totalBootMs}ms.`);

      // Stagger background Odoo mirror syncs after the server is already accepting traffic
      // so a cold start or Passenger worker respawn does not spike CPU/RAM and trigger a 503.
      setTimeout(() => startStockMirrorInterval(), 5_000).unref();
      setTimeout(() => startCustomerMirrorInterval(), 12_000).unref();
      setTimeout(() => startJobSummaryFastWatcherInterval(), 18_000).unref();
      setTimeout(() => startShopFloorOperatorAccessSyncInterval(), 20_000).unref();
      setTimeout(() => startShopFloorPendingSyncInterval(), 28_000).unref();
      setTimeout(() => startBoardIntakeSyncInterval(), 35_000).unref();
      setTimeout(() => startUserProfileSyncInterval(), 45_000).unref();
      setTimeout(() => startWeeklyShopFloorReportWarmup(), 60_000).unref();
      setTimeout(() => startSaleOrderInvoicePaymentReminderInterval(), 75_000).unref();

      void logEvent('info', 'Server started', {
        listenTarget: isPassengerRuntime ? 'passenger' : port,
        environment: env.NODE_ENV,
      }).catch((error) => {
        console.warn(
          '[startup] Server-start database log failed after startup completed:',
          error instanceof Error ? error.message : error,
        );
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown startup initialization failure.';
      markStartupFailed(message);
      console.error('[startup] Application initialization failed:', error);
      writeStartupLog('Application initialization failed.', error);
    }
  })();

  return server;
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error('[startup] Server boot failed:', error);
    process.exit(1);
  });
}
