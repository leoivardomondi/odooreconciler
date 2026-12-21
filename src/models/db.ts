import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import mysql, { Pool } from 'mysql2/promise';
import { RuntimeDatabaseConfig } from './types';
import { env } from '../utils/env';
import { decryptSecret, encryptSecret } from '../utils/crypto';

type SqlParameter = string | number | boolean | null;
type SqlParameters = SqlParameter[];
type QueryResultRow = Record<string, unknown>;
type SqliteParameter = string | number | Buffer | null;
type SqliteDatabase = {
  close(callback?: (error: Error | null) => void): void;
  exec(sql: string, callback?: (error: Error | null) => void): void;
  all(
    sql: string,
    params: SqliteParameter[],
    callback: (error: Error | null, rows: unknown[]) => void,
  ): void;
  get(
    sql: string,
    params: SqliteParameter[],
    callback: (error: Error | null, row: unknown) => void,
  ): void;
  run(
    sql: string,
    params: SqliteParameter[],
    callback: (this: { changes?: number; lastID?: number }, error: Error | null) => void,
  ): void;
};

interface ExecuteResult {
  affectedRows: number;
  insertId: number | null;
}

interface RuntimeConfigFilePayload {
  database: {
    driver: 'sqlite' | 'mysql';
    sqlitePath?: string;
    mysqlHost?: string;
    mysqlPort?: string;
    mysqlUser?: string;
    mysqlPasswordEncrypted?: string;
    mysqlDatabase?: string;
    mysqlConnectionLimit?: string;
  };
}

const runtimeConfigPath = env.APP_RUNTIME_CONFIG_PATH;

let sqliteDb: SqliteDatabase | null = null;
let mysqlPool: Pool | null = null;
let ensuredDialect: 'sqlite' | 'mysql' | null = null;
let ensureDatabasePromise: Promise<void> | null = null;

function getDatabaseInitTimeoutMs(): number {
  const configured = Number(env.DB_INIT_TIMEOUT_MS || 30000);
  return Number.isFinite(configured) && configured > 0 ? configured : 30000;
}

async function withDatabaseOperationTimeout<T>(
  label: string,
  operation: () => Promise<T>,
  timeoutMs = getDatabaseInitTimeoutMs(),
): Promise<T> {
  let timeoutHandle: NodeJS.Timeout | null = null;

  try {
    return await Promise.race([
      operation(),
      new Promise<T>((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error(`${label} did not finish within ${timeoutMs}ms.`));
        }, timeoutMs);
      }),
    ]);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${label} failed: ${detail}`, { cause: error });
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

function describeDatabaseConfig(config: RuntimeDatabaseConfig): string {
  if (config.driver === 'sqlite') {
    return `driver=sqlite sqlitePath=${config.sqlitePath}`;
  }

  return [
    'driver=mysql',
    `host=${config.mysqlHost || '[missing]'}`,
    `port=${config.mysqlPort || '[missing]'}`,
    `database=${config.mysqlDatabase || '[missing]'}`,
    `user=${config.mysqlUser || '[missing]'}`,
    `connectionLimit=${config.mysqlConnectionLimit || '[missing]'}`,
  ].join(' ');
}

function describeDatabaseError(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return String(error || '');
  }

  const detail = error as {
    code?: unknown;
    errno?: unknown;
    sqlState?: unknown;
    sqlMessage?: unknown;
    message?: unknown;
  };
  return [
    detail.code ? `code=${detail.code}` : '',
    detail.errno ? `errno=${detail.errno}` : '',
    detail.sqlState ? `sqlState=${detail.sqlState}` : '',
    detail.sqlMessage ? `sqlMessage=${detail.sqlMessage}` : '',
    detail.message ? `message=${detail.message}` : '',
  ].filter(Boolean).join(' ');
}

function validateDatabaseConfig(config: RuntimeDatabaseConfig) {
  if (config.driver === 'mysql') {
    const missing = [
      ['DB_HOST', config.mysqlHost],
      ['DB_USER', config.mysqlUser],
      ['DB_NAME', config.mysqlDatabase],
    ]
      .filter(([, value]) => !String(value || '').trim())
      .map(([label]) => label);

    if (missing.length > 0) {
      throw new Error(
        `MySQL is selected but required environment variable(s) are missing: ${missing.join(', ')}. ` +
          'Set DB_CLIENT=mysql, DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD in cPanel.',
      );
    }

    const port = Number(config.mysqlPort || 3306);
    if (!Number.isInteger(port) || port <= 0) {
      throw new Error(`DB_PORT/MYSQL_PORT must be a positive integer. Received "${config.mysqlPort}".`);
    }
  }

  if (config.driver === 'sqlite' && !config.sqlitePath.trim()) {
    throw new Error('SQLite is selected but SQLITE_PATH is missing.');
  }
}

function getSqlite3Module(): {
  Database: new (
    filename: string,
    callback?: (error: Error | null) => void,
  ) => SqliteDatabase;
} {
  try {
    return require('sqlite3') as {
      Database: new (
        filename: string,
        callback?: (error: Error | null) => void,
      ) => SqliteDatabase;
    };
  } catch (error) {
    throw new Error(
      'SQLite mode is selected, but the sqlite3 runtime could not be loaded on this server. Use DB_CLIENT=mysql on this host or install a compatible sqlite3 build.',
      { cause: error },
    );
  }
}

function readRuntimeConfigFile(): RuntimeConfigFilePayload | null {
  if (!fs.existsSync(runtimeConfigPath)) {
    return null;
  }

  const raw = fs.readFileSync(runtimeConfigPath, 'utf8').trim();
  if (!raw) {
    return null;
  }

  return JSON.parse(raw) as RuntimeConfigFilePayload;
}

function buildRuntimeDatabaseConfig(): RuntimeDatabaseConfig {
  const fileConfig = readRuntimeConfigFile()?.database;
  const mysqlHost = env.MYSQL_HOST.trim() || fileConfig?.mysqlHost || '';
  const mysqlPort = env.MYSQL_PORT.trim() || fileConfig?.mysqlPort || '3306';
  const mysqlUser = env.MYSQL_USER.trim() || fileConfig?.mysqlUser || '';
  let mysqlPassword = env.MYSQL_PASSWORD;
  if (!mysqlPassword && fileConfig?.mysqlPasswordEncrypted) {
    try {
      mysqlPassword = decryptSecret(fileConfig.mysqlPasswordEncrypted);
    } catch (error) {
      throw new Error(
        'Stored runtime MySQL password could not be decrypted. Set DB_PASSWORD in .env/cPanel environment variables with the current password, or delete storage/runtime-config.json and restart the app.',
        { cause: error },
      );
    }
  }
  const mysqlDatabase = env.MYSQL_DATABASE.trim() || fileConfig?.mysqlDatabase || '';
  const mysqlConnectionLimit =
    env.MYSQL_CONNECTION_LIMIT.trim() || fileConfig?.mysqlConnectionLimit || '10';
  const sqlitePath = env.SQLITE_PATH || fileConfig?.sqlitePath || env.SQLITE_PATH;
  const requestedDriver = (env.DB_CLIENT || fileConfig?.driver || 'mysql').trim().toLowerCase();

  const driver: 'sqlite' | 'mysql' = requestedDriver === 'mysql' ? 'mysql' : 'sqlite';

  return {
    driver,
    sqlitePath,
    mysqlHost,
    mysqlPort,
    mysqlUser,
    mysqlPassword,
    mysqlDatabase,
    mysqlConnectionLimit,
  };
}

export function getRuntimeDatabaseConfig(): RuntimeDatabaseConfig {
  return buildRuntimeDatabaseConfig();
}

export function isDatabaseInstallerEnabled(): boolean {
  return env.ENABLE_DATABASE_INSTALLER === 'true';
}

export function saveRuntimeDatabaseConfig(input: RuntimeDatabaseConfig) {
  const payload: RuntimeConfigFilePayload = {
    database: {
      driver: input.driver,
      sqlitePath: input.sqlitePath,
      mysqlHost: input.mysqlHost,
      mysqlPort: input.mysqlPort,
      mysqlUser: input.mysqlUser,
      mysqlPasswordEncrypted: input.mysqlPassword ? encryptSecret(input.mysqlPassword) : '',
      mysqlDatabase: input.mysqlDatabase,
      mysqlConnectionLimit: input.mysqlConnectionLimit,
    },
  };

  fs.mkdirSync(path.dirname(runtimeConfigPath), { recursive: true });
  fs.writeFileSync(runtimeConfigPath, JSON.stringify(payload, null, 2), 'utf8');
  ensuredDialect = null;
  if (mysqlPool) {
    void mysqlPool.end();
    mysqlPool = null;
  }
  sqliteDb = null;
}

function normalizeSqliteParams(params: SqlParameters): SqliteParameter[] {
  return params.map<SqliteParameter>((value) =>
    typeof value === 'boolean' ? (value ? 1 : 0) : value,
  );
}

function openSqliteDatabase(databasePath: string): Promise<SqliteDatabase> {
  return new Promise((resolve, reject) => {
    const { Database } = getSqlite3Module();
    const db = new Database(databasePath, (error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(db);
    });
  });
}

function sqliteExec(db: SqliteDatabase, sql: string): Promise<void> {
  return new Promise((resolve, reject) => {
    db.exec(sql, (error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

function sqliteAll<T extends QueryResultRow>(
  db: SqliteDatabase,
  sql: string,
  params: SqlParameters = [],
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    db.all(sql, normalizeSqliteParams(params), (error, rows) => {
      if (error) {
        reject(error);
        return;
      }
      resolve((rows || []) as T[]);
    });
  });
}

function sqliteRun(
  db: SqliteDatabase,
  sql: string,
  params: SqlParameters = [],
): Promise<ExecuteResult> {
  return new Promise((resolve, reject) => {
    db.run(sql, normalizeSqliteParams(params), function (
      this: { changes?: number; lastID?: number },
      error,
    ) {
      if (error) {
        reject(error);
        return;
      }
      resolve({
        affectedRows: this.changes ?? 0,
        insertId: typeof this.lastID === 'number' ? this.lastID : null,
      });
    });
  });
}

async function getSqliteDb(config = getRuntimeDatabaseConfig()): Promise<SqliteDatabase> {
  if (!sqliteDb) {
    const databasePath = path.resolve(config.sqlitePath);
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    sqliteDb = await openSqliteDatabase(databasePath);
    await sqliteExec(sqliteDb, 'PRAGMA foreign_keys = ON;');
  }

  return sqliteDb;
}

async function getMysqlPool(config = getRuntimeDatabaseConfig()): Promise<Pool> {
  if (!mysqlPool) {
    mysqlPool = mysql.createPool({
      host: config.mysqlHost,
      port: Number(config.mysqlPort || 3306),
      user: config.mysqlUser,
      password: config.mysqlPassword,
      database: config.mysqlDatabase,
      waitForConnections: true,
      connectionLimit: Math.max(1, Number(config.mysqlConnectionLimit || 10)),
      // Keep idle connections alive and recycle them before MariaDB kills them.
      // MariaDB wait_timeout is typically 28800s (8h); we ping every 60s to
      // prevent the server from closing idle sockets unexpectedly, which would
      // cause the next query on that connection to hang until connectTimeout.
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,   // First keepalive after 10s of inactivity
      // Retire connections that have sat idle in the pool too long.
      // Must be well below MariaDB wait_timeout (28800s) so the pool
      // re-establishes a fresh connection instead of reusing a dead one.
      idleTimeout: 60000,             // Release connections idle > 60s
      maxIdle: Math.max(1, Math.floor(Math.max(1, Number(config.mysqlConnectionLimit || 10)) / 2)),
      charset: 'utf8mb4',
      connectTimeout: 10000,
    });
  }

  return mysqlPool;
}

export function getDatabaseDialect(): 'sqlite' | 'mysql' {
  return getRuntimeDatabaseConfig().driver;
}

async function mysqlQuery(
  pool: Pool,
  label: string,
  sql: string,
  params?: SqlParameters,
): Promise<[unknown, unknown]> {
  return withDatabaseOperationTimeout(label, () =>
    (params ? pool.query(sql, params) : pool.query(sql)) as Promise<[unknown, unknown]>,
  );
}

async function mysqlExecute(
  pool: Pool,
  label: string,
  sql: string,
  params?: SqlParameters,
): Promise<[unknown, unknown]> {
  return withDatabaseOperationTimeout(label, () =>
    (params ? pool.execute(sql, params) : pool.execute(sql)) as Promise<[unknown, unknown]>,
  );
}

async function hasColumnSqlite(
  db: SqliteDatabase,
  tableName: string,
  columnName: string,
): Promise<boolean> {
  const rows = await sqliteAll<{ name: string }>(db, `PRAGMA table_info(${tableName})`);
  return rows.some((row) => row.name === columnName);
}

async function ensureColumnSqlite(
  db: SqliteDatabase,
  tableName: string,
  columnName: string,
  definition: string,
) {
  if (!(await hasColumnSqlite(db, tableName, columnName))) {
    await sqliteExec(db, `ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

async function hasColumnMysql(
  pool: Pool,
  tableName: string,
  columnName: string,
  schemaName: string,
) {
  const [rows] = await mysqlQuery(
    pool,
    `Checking MySQL column ${tableName}.${columnName}`,
    `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = ? AND table_name = ? AND column_name = ?
      LIMIT 1
    `,
    [schemaName, tableName, columnName],
  );
  return Array.isArray(rows) && rows.length > 0;
}

interface MysqlSchemaMetadata {
  tables: Set<string>;
  columns: Set<string>;
  indexes: Set<string>;
}

async function loadMysqlSchemaMetadata(
  pool: Pool,
  schemaName: string,
): Promise<MysqlSchemaMetadata> {
  const [columnRows] = await mysqlQuery(
    pool,
    'Loading MySQL information_schema columns',
    `
      SELECT table_name AS tableName, column_name AS columnName
      FROM information_schema.columns
      WHERE table_schema = ?
    `,
    [schemaName],
  );
  const [indexRows] = await mysqlQuery(
    pool,
    'Loading MySQL information_schema statistics',
    `
      SELECT table_name AS tableName, index_name AS indexName
      FROM information_schema.statistics
      WHERE table_schema = ?
    `,
    [schemaName],
  );

  const tables = new Set<string>();
  const columns = new Set<string>();
  if (Array.isArray(columnRows)) {
    for (const row of columnRows as Array<{ tableName?: string; columnName?: string; TABLE_NAME?: string; COLUMN_NAME?: string }>) {
      const table = String(row.tableName || row.TABLE_NAME || '').toLowerCase();
      const column = String(row.columnName || row.COLUMN_NAME || '').toLowerCase();
      if (table) {
        tables.add(table);
        if (column) {
          columns.add(`${table}.${column}`);
        }
      }
    }
  }

  const indexes = new Set<string>();
  if (Array.isArray(indexRows)) {
    for (const row of indexRows as Array<{ tableName?: string; indexName?: string; TABLE_NAME?: string; INDEX_NAME?: string }>) {
      const table = String(row.tableName || row.TABLE_NAME || '').toLowerCase();
      const index = String(row.indexName || row.INDEX_NAME || '').toLowerCase();
      if (table && index) {
        indexes.add(`${table}.${index}`);
      }
    }
  }

  return { tables, columns, indexes };
}

async function ensureColumnMysql(
  pool: Pool,
  tableName: string,
  columnName: string,
  definition: string,
  schemaName: string,
  metadata?: MysqlSchemaMetadata,
) {
  const tableKey = tableName.toLowerCase();
  const columnKey = `${tableKey}.${columnName.toLowerCase()}`;

  if (metadata) {
    if (metadata.columns.has(columnKey)) {
      return;
    }
    if (!metadata.tables.has(tableKey) && (await hasColumnMysql(pool, tableName, columnName, schemaName))) {
      metadata.columns.add(columnKey);
      return;
    }
  } else if (await hasColumnMysql(pool, tableName, columnName, schemaName)) {
    return;
  }

  await mysqlExecute(
    pool,
    `Adding MySQL column ${tableName}.${columnName}`,
    `ALTER TABLE \`${tableName}\` ADD COLUMN \`${columnName}\` ${definition}`,
  );
  if (metadata) {
    metadata.tables.add(tableKey);
    metadata.columns.add(columnKey);
  }
}

async function ensureIndexMysql(
  pool: Pool,
  tableName: string,
  indexName: string,
  columnDefinitions: string,
  schemaName: string,
  metadata?: MysqlSchemaMetadata,
) {
  const tableKey = tableName.toLowerCase();
  const indexKey = `${tableKey}.${indexName.toLowerCase()}`;

  if (metadata) {
    if (metadata.indexes.has(indexKey)) {
      return;
    }
    if (metadata.tables.has(tableKey)) {
      await mysqlExecute(
        pool,
        `Adding MySQL index ${tableName}.${indexName}`,
        `ALTER TABLE \`${tableName}\` ADD INDEX \`${indexName}\` (${columnDefinitions})`,
      );
      metadata.indexes.add(indexKey);
      return;
    }
  }

  const [rows] = await mysqlQuery(
    pool,
    `Checking MySQL index ${tableName}.${indexName}`,
    `
      SELECT index_name
      FROM information_schema.statistics
      WHERE table_schema = ? AND table_name = ? AND index_name = ?
      LIMIT 1
    `,
    [schemaName, tableName, indexName],
  );
  if (!Array.isArray(rows) || rows.length === 0) {
    await mysqlExecute(
      pool,
      `Adding MySQL index ${tableName}.${indexName}`,
      `ALTER TABLE \`${tableName}\` ADD INDEX \`${indexName}\` (${columnDefinitions})`,
    );
  }
  if (metadata) {
    metadata.indexes.add(indexKey);
  }
}

async function ensureSqliteDatabase(config: RuntimeDatabaseConfig) {
  const db = await getSqliteDb(config);
  await sqliteExec(db, `
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      odoo_base_url TEXT NOT NULL DEFAULT '',
      odoo_database TEXT NOT NULL DEFAULT '',
      odoo_username TEXT NOT NULL DEFAULT '',
      odoo_api_key_encrypted TEXT NOT NULL DEFAULT '',
      odoo_shop_floor_password_encrypted TEXT NOT NULL DEFAULT '',
      field_mapping_json TEXT NOT NULL DEFAULT '{}',
      parser_config_json TEXT NOT NULL DEFAULT '{}',
      ai_config_json TEXT NOT NULL DEFAULT '{}',
      scheduler_config_json TEXT NOT NULL DEFAULT '{}',
      stock_config_json TEXT NOT NULL DEFAULT '{}',
      mail_config_json TEXT NOT NULL DEFAULT '{}',
      payroll_bridge_config_json TEXT NOT NULL DEFAULT '{}',
      connection_status TEXT NOT NULL DEFAULT 'not_configured',
      connection_checked_at TEXT,
      connection_message TEXT,
      connection_version TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    INSERT OR IGNORE INTO settings (id) VALUES (1);

    CREATE TABLE IF NOT EXISTS shop_floor_feature_flags (
      feature_key TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS logs (
      id TEXT PRIMARY KEY,
      history_id TEXT,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      context_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS history (
      id TEXT PRIMARY KEY,
      order_id INTEGER NOT NULL,
      order_name TEXT NOT NULL,
      attachment_id INTEGER NOT NULL,
      attachment_name TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT,
      error_message TEXT,
      extracted_result_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS extracted_results (
      id TEXT PRIMARY KEY,
      history_id TEXT NOT NULL,
      order_id INTEGER NOT NULL,
      order_name TEXT NOT NULL,
      attachment_id INTEGER NOT NULL,
      attachment_name TEXT NOT NULL,
      result_json TEXT NOT NULL,
      raw_text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      pdf_signature TEXT,
      FOREIGN KEY (history_id) REFERENCES history(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS odoo_model_fields_cache (
      model_name TEXT PRIMARY KEY,
      fields_json TEXT NOT NULL DEFAULT '[]',
      fetched_at TEXT
    );

    CREATE TABLE IF NOT EXISTS scheduler_runs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      trigger_source TEXT NOT NULL,
      started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      finished_at TEXT,
      scanned_count INTEGER NOT NULL DEFAULT 0,
      processed_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      summary TEXT,
      error_message TEXT,
      context_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS scheduler_runtime_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      lock_run_id TEXT,
      lock_acquired_at TEXT,
      stop_requested_at TEXT,
      last_successful_run_id TEXT,
      last_successful_finished_at TEXT,
      last_checkpoint_at TEXT,
      last_error_run_id TEXT,
      last_error_message TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    INSERT OR IGNORE INTO scheduler_runtime_state (id) VALUES (1);

    CREATE TABLE IF NOT EXISTS stock_processed_items (
      id TEXT PRIMARY KEY,
      order_id INTEGER NOT NULL,
      extraction_signature TEXT NOT NULL,
      variant_id INTEGER NOT NULL,
      normalized_color TEXT NOT NULL DEFAULT '',
      quantity_added_meters INTEGER NOT NULL DEFAULT 0,
      history_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS stock_processing_locks (
      lock_key TEXT PRIMARY KEY,
      order_id INTEGER NOT NULL,
      extraction_signature TEXT NOT NULL,
      acquired_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS stock_reversed_items (
      processed_item_id TEXT PRIMARY KEY,
      order_id INTEGER NOT NULL,
      reversed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS po_bill_processing_locks (
      attachment_id INTEGER PRIMARY KEY,
      acquired_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS po_bill_unreadable_notifications (
      attachment_id INTEGER PRIMARY KEY,
      attachment_name TEXT NOT NULL DEFAULT '',
      notified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS ai_credential_failure_notifications (
      attachment_id INTEGER NOT NULL,
      failure_signature TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      notified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (attachment_id, failure_signature)
    );

    CREATE TABLE IF NOT EXISTS po_bill_processed_documents (
      attachment_id INTEGER PRIMARY KEY,
      attachment_name TEXT NOT NULL DEFAULT '',
      document_id INTEGER,
      folder_name TEXT,
      company_name TEXT,
      purchase_order_id INTEGER,
      purchase_order_name TEXT,
      vendor_bill_id INTEGER,
      vendor_bill_name TEXT,
      invoice_fingerprint TEXT,
      invoice_number TEXT,
      invoice_vendor TEXT,
      invoice_total REAL,
      status TEXT NOT NULL DEFAULT 'processed',
      mode TEXT,
      summary TEXT,
      processed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      attempt_count INTEGER NOT NULL DEFAULT 1,
      last_skipped_at TEXT
    );

    CREATE TABLE IF NOT EXISTS mpesa_statement_batches (
      id TEXT PRIMARY KEY,
      original_filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'needs_review',
      transaction_count INTEGER NOT NULL DEFAULT 0,
      matched_count INTEGER NOT NULL DEFAULT 0,
      warning_count INTEGER NOT NULL DEFAULT 0,
      warnings_json TEXT NOT NULL DEFAULT '[]',
      raw_text_preview TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS mpesa_transactions (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      row_index INTEGER NOT NULL DEFAULT 0,
      transaction_date TEXT,
      completion_time TEXT,
      receipt_number TEXT,
      details TEXT NOT NULL DEFAULT '',
      paid_in REAL,
      withdrawn REAL,
      balance REAL,
      amount REAL,
      direction TEXT NOT NULL DEFAULT 'unknown',
      counterparty TEXT,
      phone_number TEXT,
      transaction_type TEXT NOT NULL DEFAULT 'unknown',
      matched_po_id INTEGER,
      matched_po_name TEXT,
      match_confidence REAL,
      user_category TEXT,
      user_supplier TEXT,
      review_status TEXT NOT NULL DEFAULT 'new',
      notes TEXT,
      ai_notes TEXT,
      candidates_json TEXT NOT NULL DEFAULT '[]',
      raw_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (batch_id) REFERENCES mpesa_statement_batches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS mpesa_extraction_jobs (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      job_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      original_filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      previous_stored_filename TEXT,
      error_message TEXT,
      transaction_count INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TEXT,
      completed_at TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      next_retry_at TEXT,
      FOREIGN KEY (batch_id) REFERENCES mpesa_statement_batches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_mpesa_extraction_jobs_status
      ON mpesa_extraction_jobs(status, created_at);

    CREATE TABLE IF NOT EXISTS invoice_extraction_jobs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      original_filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      preferred_ocr TEXT NOT NULL DEFAULT 'auto',
      stage TEXT NOT NULL DEFAULT 'queued',
      progress INTEGER NOT NULL DEFAULT 0,
      result_json TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TEXT,
      completed_at TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      next_retry_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_invoice_extraction_jobs_status
      ON invoice_extraction_jobs(status, created_at);

    CREATE TABLE IF NOT EXISTS po_bill_manual_jobs (
      id TEXT PRIMARY KEY,
      attachment_id INTEGER NOT NULL,
      purchase_order_search TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'review',
      status TEXT NOT NULL DEFAULT 'pending',
      result_json TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TEXT,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_po_bill_manual_jobs_status
      ON po_bill_manual_jobs(status, created_at);

    CREATE TABLE IF NOT EXISTS shop_floor_validation_jobs (
      id TEXT PRIMARY KEY,
      job_type TEXT NOT NULL DEFAULT 'receipt',
      picking_id INTEGER NOT NULL,
      actor_email TEXT NOT NULL DEFAULT '',
      actor_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TEXT,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_shop_floor_validation_jobs_status
      ON shop_floor_validation_jobs(status, created_at);

    CREATE INDEX IF NOT EXISTS idx_shop_floor_validation_jobs_picking
      ON shop_floor_validation_jobs(picking_id, job_type);

    CREATE TABLE IF NOT EXISTS mo_board_balance_logs (
      id TEXT PRIMARY KEY,
      mo_id INTEGER NOT NULL,
      mo_name TEXT NOT NULL,
      sales_order TEXT NOT NULL DEFAULT '',
      partner_id INTEGER NOT NULL DEFAULT 0,
      client_name TEXT NOT NULL DEFAULT '',
      product_id INTEGER NOT NULL DEFAULT 0,
      product_name TEXT NOT NULL,
      boards_in REAL NOT NULL DEFAULT 0,
      boards_used REAL NOT NULL DEFAULT 0,
      boards_balance REAL NOT NULL DEFAULT 0,
      closed_by TEXT NOT NULL DEFAULT '',
      closed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_mo_board_balance_logs_partner
      ON mo_board_balance_logs(partner_id, sales_order);

    CREATE TABLE IF NOT EXISTS board_balance_transfers (
      id TEXT PRIMARY KEY,
      transfer_type TEXT NOT NULL,
      from_partner_id INTEGER NOT NULL DEFAULT 0,
      from_client_name TEXT NOT NULL,
      from_sales_order TEXT NOT NULL DEFAULT '',
      to_partner_id INTEGER NOT NULL DEFAULT 0,
      to_client_name TEXT NOT NULL DEFAULT '',
      to_sales_order TEXT NOT NULL DEFAULT '',
      product_id INTEGER NOT NULL DEFAULT 0,
      product_name TEXT NOT NULL,
      quantity REAL NOT NULL,
      notes TEXT,
      actor_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_board_balance_transfers_from
      ON board_balance_transfers(from_partner_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_board_balance_transfers_to
      ON board_balance_transfers(to_partner_id, created_at);

    CREATE TABLE IF NOT EXISTS mpesa_category_training_rules (
      id TEXT PRIMARY KEY,
      match_scope TEXT NOT NULL DEFAULT 'any',
      match_text TEXT NOT NULL,
      category TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      sample_text TEXT,
      confidence REAL NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      hit_count INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(match_scope, match_text, category)
    );

    CREATE TABLE IF NOT EXISTS auth_login_challenges (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      redirect_path TEXT NOT NULL DEFAULT '/dashboard',
      expires_at TEXT NOT NULL,
      attempts_remaining INTEGER NOT NULL DEFAULT 5,
      consumed_at TEXT,
      requested_ip TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      apps TEXT,
      csrf_token TEXT NOT NULL,
      user_agent_hash TEXT NOT NULL DEFAULT '',
      ip_address TEXT,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS auth_attempts (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      email TEXT,
      ip_address TEXT,
      success INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS auth_login_events (
      id TEXT PRIMARY KEY,
      email TEXT,
      role TEXT,
      event_type TEXT NOT NULL,
      auth_method TEXT,
      success INTEGER NOT NULL DEFAULT 0,
      ip_address TEXT,
      location_label TEXT,
      location_source TEXT,
      user_agent TEXT,
      detail TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS auth_approved_users (
      email TEXT PRIMARY KEY,
      role TEXT NOT NULL DEFAULT 'user',
      apps TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      password_hash TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS app_user_profiles (
      email TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      odoo_employee_id INTEGER,
      photo_url TEXT,
      synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS stock_product_mirror (
      product_id INTEGER PRIMARY KEY,
      product_name TEXT NOT NULL,
      available_qty REAL NOT NULL DEFAULT 0,
      free_qty REAL NOT NULL DEFAULT 0,
      forecast_qty REAL NOT NULL DEFAULT 0,
      incoming_qty REAL NOT NULL DEFAULT 0,
      outgoing_qty REAL NOT NULL DEFAULT 0,
      warehouse_id INTEGER,
      synced_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'pending',
      sync_error TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS customer_partner_mirror (
      partner_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      ref TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      synced_at TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_customer_partner_name ON customer_partner_mirror (name);
    CREATE INDEX IF NOT EXISTS idx_customer_partner_phone ON customer_partner_mirror (phone);
    CREATE INDEX IF NOT EXISTS idx_customer_partner_ref ON customer_partner_mirror (ref);

    CREATE TABLE IF NOT EXISTS staff_onboarding_applications (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      personal_email TEXT NOT NULL,
      mobile_phone TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      odoo_applicant_id INTEGER,
      odoo_employee_id INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      error_message TEXT,
      submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reviewed_at TEXT,
      reviewed_by TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS board_intake_queue (
      id TEXT PRIMARY KEY,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      partner_id INTEGER NOT NULL,
      customer_name TEXT NOT NULL,
      quantity REAL NOT NULL,
      actor_name TEXT NOT NULL,
      actor_email TEXT,
      vehicle_registration TEXT,
      arrival_date TEXT,
      arrival_time TEXT,
      gate TEXT,
      is_purchase INTEGER DEFAULT 0,
      purchase_order_reference TEXT,
      no_backorder INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      odoo_stock_quantity REAL,
      reverted_at TEXT,
      reverted_by TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      last_attempt_at TEXT,
      next_retry_at TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      synced_at TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS shop_floor_dashboard_snapshots (
      user_email TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      synced_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS shop_floor_shared_cache (
      cache_key TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      synced_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS shop_floor_pending_processes (
      id TEXT PRIMARY KEY,
      process_type TEXT NOT NULL DEFAULT 'board_intake',
      mo_id INTEGER NOT NULL,
      mo_name TEXT NOT NULL,
      origin TEXT,
      partner_id INTEGER NOT NULL,
      partner_name TEXT NOT NULL,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      qty_needed REAL NOT NULL DEFAULT 0,
      qty_reserved REAL NOT NULL DEFAULT 0,
      qty_missing REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      loaded_at TEXT,
      loaded_by TEXT,
      last_synced_at TEXT,
      is_mo_closed INTEGER NOT NULL DEFAULT 0,
      no_backorder_closed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS shop_floor_operators (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      job_title TEXT,
      department TEXT,
      work_email TEXT,
      mobile_phone TEXT,
      user_id INTEGER,
      user_name TEXT,
      photo_url TEXT,
      checked_in INTEGER NOT NULL DEFAULT 0,
      checked_out INTEGER NOT NULL DEFAULT 0,
      check_in_time TEXT,
      assigned_items_json TEXT,
      priority INTEGER NOT NULL DEFAULT 2,
      active INTEGER NOT NULL DEFAULT 1,
      pin TEXT,
      synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_sf_operators_active ON shop_floor_operators(active, priority, name);
    CREATE INDEX IF NOT EXISTS idx_sf_operators_email ON shop_floor_operators(work_email);

    CREATE TABLE IF NOT EXISTS shop_floor_trusted_devices (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      device_label TEXT NOT NULL,
      authorized_by TEXT NOT NULL,
      ip_address TEXT,
      last_ip_address TEXT,
      user_agent TEXT,
      is_site_network INTEGER NOT NULL DEFAULT 0,
      revoked INTEGER NOT NULL DEFAULT 0,
      revoked_by TEXT,
      revoked_at TEXT,
      last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_sf_trusted_devices_revoked ON shop_floor_trusted_devices(revoked, created_at);
    CREATE INDEX IF NOT EXISTS idx_sf_snapshots_synced ON shop_floor_dashboard_snapshots(synced_at);
    CREATE INDEX IF NOT EXISTS idx_sf_pending_status_partner ON shop_floor_pending_processes(status, partner_id);
    CREATE INDEX IF NOT EXISTS idx_sf_pending_mo_product ON shop_floor_pending_processes(mo_id, product_id);

    CREATE TABLE IF NOT EXISTS cross_company_po_logs (
      id TEXT PRIMARY KEY,
      source_po_id INTEGER NOT NULL,
      source_po_name TEXT NOT NULL,
      source_company_id INTEGER NOT NULL DEFAULT 1,
      target_company_id INTEGER NOT NULL DEFAULT 3,
      target_po_id INTEGER,
      target_po_name TEXT,
      partner_id INTEGER,
      partner_name TEXT,
      tax_option TEXT NOT NULL DEFAULT 'ETR',
      amount_total REAL,
      currency TEXT DEFAULT 'KES',
      source_state TEXT,
      target_state TEXT,
      origin TEXT,
      bill_id INTEGER,
      bill_name TEXT,
      payment_id INTEGER,
      payment_name TEXT,
      action TEXT NOT NULL,
      message TEXT,
      moved_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_cc_po_logs_source ON cross_company_po_logs(source_po_id);
    CREATE INDEX IF NOT EXISTS idx_cc_po_logs_target ON cross_company_po_logs(target_po_id);
    CREATE INDEX IF NOT EXISTS idx_cc_po_logs_tax ON cross_company_po_logs(tax_option, target_company_id);

    CREATE INDEX IF NOT EXISTS idx_board_intake_queue_status ON board_intake_queue(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_board_intake_arrival ON board_intake_queue(arrival_date);
    CREATE INDEX IF NOT EXISTS idx_board_intake_created ON board_intake_queue(created_at);

    CREATE INDEX IF NOT EXISTS idx_staff_onboarding_status
      ON staff_onboarding_applications(status, submitted_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_onboarding_odoo_applicant
      ON staff_onboarding_applications(odoo_applicant_id);

    CREATE INDEX IF NOT EXISTS idx_logs_history_id ON logs(history_id);
    CREATE INDEX IF NOT EXISTS idx_history_order_id ON history(order_id);
    CREATE INDEX IF NOT EXISTS idx_extracted_results_history_id ON extracted_results(history_id);
    CREATE INDEX IF NOT EXISTS idx_scheduler_runs_started_at ON scheduler_runs(started_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_processed_unique
      ON stock_processed_items(order_id, extraction_signature, variant_id);
    CREATE INDEX IF NOT EXISTS idx_stock_processed_order_signature
      ON stock_processed_items(order_id, extraction_signature);
    CREATE INDEX IF NOT EXISTS idx_stock_locks_order_signature
      ON stock_processing_locks(order_id, extraction_signature);
    CREATE INDEX IF NOT EXISTS idx_stock_reversed_order
      ON stock_reversed_items(order_id);
    CREATE INDEX IF NOT EXISTS idx_po_bill_processed_status
      ON po_bill_processed_documents(status, processed_at);
    CREATE INDEX IF NOT EXISTS idx_mpesa_batches_created
      ON mpesa_statement_batches(created_at);
    CREATE INDEX IF NOT EXISTS idx_mpesa_transactions_batch
      ON mpesa_transactions(batch_id, row_index);
    CREATE INDEX IF NOT EXISTS idx_mpesa_transactions_receipt
      ON mpesa_transactions(receipt_number);
    CREATE INDEX IF NOT EXISTS idx_auth_login_challenges_email
      ON auth_login_challenges(email, created_at);
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_email
      ON auth_sessions(email, expires_at);
    CREATE INDEX IF NOT EXISTS idx_auth_attempts_scope
      ON auth_attempts(scope, created_at);
    CREATE INDEX IF NOT EXISTS idx_auth_login_events_created
      ON auth_login_events(created_at);
    CREATE INDEX IF NOT EXISTS idx_auth_login_events_email
      ON auth_login_events(email, created_at);
  `);

  await ensureColumnSqlite(db, 'settings', 'scheduler_config_json', `TEXT NOT NULL DEFAULT '{}'`);
  await ensureColumnSqlite(db, 'settings', 'odoo_shop_floor_password_encrypted', `TEXT NOT NULL DEFAULT ''`);
  await ensureColumnSqlite(db, 'settings', 'ai_config_json', `TEXT NOT NULL DEFAULT '{}'`);
  await ensureColumnSqlite(db, 'settings', 'stock_config_json', `TEXT NOT NULL DEFAULT '{}'`);
  await ensureColumnSqlite(db, 'settings', 'mail_config_json', `TEXT NOT NULL DEFAULT '{}'`);
  await ensureColumnSqlite(db, 'settings', 'payroll_bridge_config_json', `TEXT NOT NULL DEFAULT '{}'`);
  await ensureColumnSqlite(db, 'history', 'computed_signature', 'TEXT');
  await ensureColumnSqlite(db, 'history', 'stored_signature', 'TEXT');
  await ensureColumnSqlite(db, 'history', 'signature_comparison', 'TEXT');
  await ensureColumnSqlite(db, 'history', 'send_skipped', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumnSqlite(db, 'history', 'signature_written', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumnSqlite(db, 'extracted_results', 'pdf_signature', 'TEXT');
  await ensureColumnSqlite(db, 'auth_sessions', 'role', `TEXT NOT NULL DEFAULT 'user'`);
  await ensureColumnSqlite(db, 'auth_sessions', 'apps', 'TEXT');
  await ensureColumnSqlite(db, 'auth_approved_users', 'password_hash', 'TEXT');
  await ensureColumnSqlite(db, 'auth_approved_users', 'apps', 'TEXT');
  await ensureColumnSqlite(db, 'scheduler_runtime_state', 'last_checkpoint_at', 'TEXT');
  await ensureColumnSqlite(db, 'scheduler_runtime_state', 'stop_requested_at', 'TEXT');
  await ensureColumnSqlite(db, 'scheduler_runtime_state', 'last_error_run_id', 'TEXT');
  await ensureColumnSqlite(db, 'scheduler_runtime_state', 'last_error_message', 'TEXT');
  await ensureColumnSqlite(db, 'po_bill_processed_documents', 'attempt_count', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumnSqlite(db, 'po_bill_processed_documents', 'last_skipped_at', 'TEXT');
  await ensureColumnSqlite(db, 'po_bill_processed_documents', 'invoice_fingerprint', 'TEXT');
  await ensureColumnSqlite(db, 'po_bill_processed_documents', 'invoice_number', 'TEXT');
  await ensureColumnSqlite(db, 'po_bill_processed_documents', 'invoice_vendor', 'TEXT');
  await ensureColumnSqlite(db, 'po_bill_processed_documents', 'invoice_total', 'REAL');
  await ensureColumnSqlite(db, 'mpesa_transactions', 'ai_notes', 'TEXT');
  await ensureColumnSqlite(db, 'board_intake_queue', 'vehicle_registration', 'TEXT');
  await ensureColumnSqlite(db, 'board_intake_queue', 'arrival_date', 'TEXT');
  await ensureColumnSqlite(db, 'board_intake_queue', 'arrival_time', 'TEXT');
  await ensureColumnSqlite(db, 'board_intake_queue', 'gate', 'TEXT');
  await ensureColumnSqlite(db, 'board_intake_queue', 'retry_count', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumnSqlite(db, 'board_intake_queue', 'last_attempt_at', 'TEXT');
  await ensureColumnSqlite(db, 'board_intake_queue', 'next_retry_at', 'TEXT');
  await ensureColumnSqlite(db, 'board_intake_queue', 'reverted_at', 'TEXT');
  await ensureColumnSqlite(db, 'board_intake_queue', 'reverted_by', 'TEXT');
  await ensureColumnSqlite(db, 'board_intake_queue', 'no_backorder', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumnSqlite(db, 'mpesa_extraction_jobs', 'retry_count', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumnSqlite(db, 'mpesa_extraction_jobs', 'next_retry_at', 'TEXT');
  await ensureColumnSqlite(db, 'invoice_extraction_jobs', 'retry_count', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumnSqlite(db, 'invoice_extraction_jobs', 'next_retry_at', 'TEXT');
  await ensureColumnSqlite(db, 'app_user_profiles', 'photo_url', 'TEXT');
  await ensureColumnSqlite(db, 'shop_floor_pending_processes', 'is_mo_closed', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumnSqlite(db, 'shop_floor_pending_processes', 'no_backorder_closed', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumnSqlite(db, 'shop_floor_operators', 'pin', 'TEXT');
  await sqliteExec(db, 'CREATE INDEX IF NOT EXISTS idx_sf_operators_pin ON shop_floor_operators(pin);').catch(() => undefined);

  await sqliteExec(db, `
    UPDATE settings
    SET mail_config_json = REPLACE(mail_config_json, '"hour":8', '"hour":7')
    WHERE id = 1 AND mail_config_json LIKE '%"systemKey":"weekly-shop-floor-report"%' AND mail_config_json LIKE '%"hour":8%';
  `).catch(() => undefined);
}

async function ensureMysqlDatabase(config: RuntimeDatabaseConfig) {
  const pool = await getMysqlPool(config);
  const query = async (label: string, sql: string) => {
    await mysqlQuery(pool, `MySQL database initialization: ${label}`, sql);
  };
  const currentSchemaHash = createHash('sha256')
    .update(ensureMysqlDatabase.toString())
    .digest('hex')
    .slice(0, 32);

  // Fast path on warm schema: 1 single indexed PK read verifies both connectivity and schema currency,
  // avoiding ~87 sequential DDL and information_schema queries on every Passenger worker cold start.
  if (process.env.FORCE_DB_SCHEMA_SYNC !== 'true') {
    try {
      const [metaRows] = await mysqlQuery(
        pool,
        'MySQL schema version fast-path check',
        'SELECT schema_hash AS schemaHash FROM app_schema_meta WHERE id = 1 LIMIT 1',
      );
      if (
        Array.isArray(metaRows) &&
        metaRows.length > 0 &&
        String((metaRows[0] as { schemaHash?: string }).schemaHash || '') === currentSchemaHash
      ) {
        return;
      }
    } catch (error) {
      const cause = error instanceof Error && 'cause' in error ? (error as { cause?: unknown }).cause : error;
      const errObj = (cause || error) as { code?: unknown; errno?: unknown; message?: unknown };
      const isMissingMetaTable =
        errObj?.code === 'ER_NO_SUCH_TABLE' ||
        errObj?.errno === 1146 ||
        /doesn't exist/i.test(String(errObj?.message || ''));
      if (!isMissingMetaTable) {
        throw error;
      }
    }
  }

  await query('connectivity check', 'SELECT 1');
  const metadata = await loadMysqlSchemaMetadata(pool, config.mysqlDatabase);
  const ensureColumn = (tableName: string, columnName: string, definition: string) =>
    ensureColumnMysql(pool, tableName, columnName, definition, config.mysqlDatabase, metadata);
  const ensureIndex = (tableName: string, indexName: string, columnDefinitions: string) =>
    ensureIndexMysql(pool, tableName, indexName, columnDefinitions, config.mysqlDatabase, metadata);

  await query('create settings table', `
    CREATE TABLE IF NOT EXISTS settings (
      id INT PRIMARY KEY,
      odoo_base_url TEXT NOT NULL,
      odoo_database TEXT NOT NULL,
      odoo_username TEXT NOT NULL,
      odoo_api_key_encrypted TEXT NOT NULL,
      odoo_shop_floor_password_encrypted TEXT NOT NULL,
      field_mapping_json LONGTEXT NOT NULL,
      parser_config_json LONGTEXT NOT NULL,
      ai_config_json LONGTEXT NOT NULL,
      scheduler_config_json LONGTEXT NOT NULL,
      stock_config_json LONGTEXT NOT NULL,
      mail_config_json LONGTEXT NULL,
      payroll_bridge_config_json LONGTEXT NULL,
      connection_status VARCHAR(32) NOT NULL DEFAULT 'not_configured',
      connection_checked_at DATETIME NULL,
      connection_message TEXT NULL,
      connection_version TEXT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await ensureColumn('settings', 'scheduler_config_json', 'LONGTEXT NOT NULL');
  await ensureColumn('settings', 'odoo_shop_floor_password_encrypted', 'TEXT NOT NULL');
  await ensureColumn('settings', 'ai_config_json', 'LONGTEXT NOT NULL');
  await ensureColumn('settings', 'stock_config_json', 'LONGTEXT NOT NULL');
  await ensureColumn('settings', 'mail_config_json', 'LONGTEXT NULL');
  await ensureColumn('settings', 'payroll_bridge_config_json', 'LONGTEXT NULL');

  await query('insert default settings row', `
    INSERT IGNORE INTO settings (
      id,
      odoo_base_url,
      odoo_database,
      odoo_username,
      odoo_api_key_encrypted,
      odoo_shop_floor_password_encrypted,
      field_mapping_json,
      parser_config_json,
      ai_config_json,
      scheduler_config_json,
      stock_config_json,
      connection_status
    ) VALUES (1, '', '', '', '', '', '{}', '{}', '{}', '{}', '{}', 'not_configured')
  `);

  await query('create shop floor feature flags table', `
    CREATE TABLE IF NOT EXISTS shop_floor_feature_flags (
      feature_key VARCHAR(64) PRIMARY KEY,
      enabled TINYINT(1) NOT NULL DEFAULT 1,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await query('create logs table', `
    CREATE TABLE IF NOT EXISTS logs (
      id VARCHAR(64) PRIMARY KEY,
      history_id VARCHAR(64) NULL,
      level VARCHAR(16) NOT NULL,
      message TEXT NOT NULL,
      context_json LONGTEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_logs_history_id (history_id)
    )
  `);

  await query('create history table', `
    CREATE TABLE IF NOT EXISTS history (
      id VARCHAR(64) PRIMARY KEY,
      order_id INT NOT NULL,
      order_name TEXT NOT NULL,
      attachment_id INT NOT NULL,
      attachment_name TEXT NOT NULL,
      status VARCHAR(64) NOT NULL,
      summary TEXT NULL,
      error_message TEXT NULL,
      extracted_result_id VARCHAR(64) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      computed_signature TEXT NULL,
      stored_signature TEXT NULL,
      signature_comparison VARCHAR(32) NULL,
      send_skipped TINYINT(1) NOT NULL DEFAULT 0,
      signature_written TINYINT(1) NOT NULL DEFAULT 0,
      INDEX idx_history_order_id (order_id)
    )
  `);

  await query('create extracted_results table', `
    CREATE TABLE IF NOT EXISTS extracted_results (
      id VARCHAR(64) PRIMARY KEY,
      history_id VARCHAR(64) NOT NULL,
      order_id INT NOT NULL,
      order_name TEXT NOT NULL,
      attachment_id INT NOT NULL,
      attachment_name TEXT NOT NULL,
      result_json LONGTEXT NOT NULL,
      raw_text LONGTEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      pdf_signature TEXT NULL,
      INDEX idx_extracted_results_history_id (history_id)
    )
  `);

  await query('create odoo_model_fields_cache table', `
    CREATE TABLE IF NOT EXISTS odoo_model_fields_cache (
      model_name VARCHAR(191) PRIMARY KEY,
      fields_json LONGTEXT NOT NULL,
      fetched_at DATETIME NULL
    )
  `);

  await query('create scheduler_runs table', `
    CREATE TABLE IF NOT EXISTS scheduler_runs (
      id VARCHAR(64) PRIMARY KEY,
      status VARCHAR(64) NOT NULL,
      trigger_source VARCHAR(32) NOT NULL,
      started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      finished_at DATETIME NULL,
      scanned_count INT NOT NULL DEFAULT 0,
      processed_count INT NOT NULL DEFAULT 0,
      skipped_count INT NOT NULL DEFAULT 0,
      failed_count INT NOT NULL DEFAULT 0,
      summary TEXT NULL,
      error_message TEXT NULL,
      context_json LONGTEXT NOT NULL,
      INDEX idx_scheduler_runs_started_at (started_at)
    )
  `);

  await query('create scheduler_runtime_state table', `
    CREATE TABLE IF NOT EXISTS scheduler_runtime_state (
      id INT PRIMARY KEY,
      lock_run_id VARCHAR(64) NULL,
      lock_acquired_at DATETIME NULL,
      stop_requested_at DATETIME NULL,
      last_successful_run_id VARCHAR(64) NULL,
      last_successful_finished_at DATETIME NULL,
      last_checkpoint_at DATETIME NULL,
      last_error_run_id VARCHAR(64) NULL,
      last_error_message TEXT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await query('insert scheduler_runtime_state row', `
    INSERT IGNORE INTO scheduler_runtime_state (
      id,
      lock_run_id,
      lock_acquired_at,
      last_successful_run_id,
      last_successful_finished_at,
      last_checkpoint_at,
      last_error_run_id,
      last_error_message
    ) VALUES (1, NULL, NULL, NULL, NULL, NULL, NULL, NULL)
  `);

  await query('create stock_processed_items table', `
    CREATE TABLE IF NOT EXISTS stock_processed_items (
      id VARCHAR(64) PRIMARY KEY,
      order_id INT NOT NULL,
      extraction_signature VARCHAR(255) NOT NULL,
      variant_id INT NOT NULL,
      normalized_color VARCHAR(255) NOT NULL DEFAULT '',
      quantity_added_meters INT NOT NULL DEFAULT 0,
      history_id VARCHAR(64) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY idx_stock_processed_unique (order_id, extraction_signature, variant_id),
      KEY idx_stock_processed_order_signature (order_id, extraction_signature)
    )
  `);

  await query('create stock_processing_locks table', `
    CREATE TABLE IF NOT EXISTS stock_processing_locks (
      lock_key VARCHAR(255) PRIMARY KEY,
      order_id INT NOT NULL,
      extraction_signature VARCHAR(255) NOT NULL,
      acquired_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_stock_locks_order_signature (order_id, extraction_signature)
    )
  `);

  await query('create stock_reversed_items table', `
    CREATE TABLE IF NOT EXISTS stock_reversed_items (
      processed_item_id VARCHAR(64) PRIMARY KEY,
      order_id INT NOT NULL,
      reversed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_stock_reversed_order (order_id)
    )
  `);

  await query('create po_bill_processing_locks table', `
    CREATE TABLE IF NOT EXISTS po_bill_processing_locks (
      attachment_id INT PRIMARY KEY,
      acquired_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await query('create po_bill_unreadable_notifications table', `
    CREATE TABLE IF NOT EXISTS po_bill_unreadable_notifications (
      attachment_id INT PRIMARY KEY,
      attachment_name VARCHAR(1024) NOT NULL DEFAULT '',
      notified_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await query('create ai_credential_failure_notifications table', `
    CREATE TABLE IF NOT EXISTS ai_credential_failure_notifications (
      attachment_id INT NOT NULL,
      failure_signature VARCHAR(128) NOT NULL,
      provider VARCHAR(64) NOT NULL DEFAULT '',
      model VARCHAR(255) NOT NULL DEFAULT '',
      notified_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (attachment_id, failure_signature)
    )
  `);

  await query('create po_bill_processed_documents table', `
    CREATE TABLE IF NOT EXISTS po_bill_processed_documents (
      attachment_id INT PRIMARY KEY,
      attachment_name VARCHAR(1024) NOT NULL DEFAULT '',
      document_id INT NULL,
      folder_name VARCHAR(255) NULL,
      company_name VARCHAR(255) NULL,
      purchase_order_id INT NULL,
      purchase_order_name VARCHAR(255) NULL,
      vendor_bill_id INT NULL,
      vendor_bill_name VARCHAR(255) NULL,
      invoice_fingerprint VARCHAR(128) NULL,
      invoice_number VARCHAR(255) NULL,
      invoice_vendor VARCHAR(255) NULL,
      invoice_total DECIMAL(18, 2) NULL,
      status VARCHAR(64) NOT NULL DEFAULT 'processed',
      mode VARCHAR(32) NULL,
      summary LONGTEXT NULL,
      processed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      attempt_count INT NOT NULL DEFAULT 1,
      last_skipped_at DATETIME NULL,
      KEY idx_po_bill_processed_status (status, processed_at),
      KEY idx_po_bill_processed_invoice_fingerprint (invoice_fingerprint)
    )
  `);

  await ensureColumn('po_bill_processed_documents', 'attempt_count', 'INT NOT NULL DEFAULT 1');
  await ensureColumn('po_bill_processed_documents', 'last_skipped_at', 'DATETIME NULL');
  await ensureColumn('po_bill_processed_documents', 'invoice_fingerprint', 'VARCHAR(128) NULL');
  await ensureColumn('po_bill_processed_documents', 'invoice_number', 'VARCHAR(255) NULL');
  await ensureColumn('po_bill_processed_documents', 'invoice_vendor', 'VARCHAR(255) NULL');
  await ensureColumn('po_bill_processed_documents', 'invoice_total', 'DECIMAL(18, 2) NULL');

  await query('create mpesa_statement_batches table', `
    CREATE TABLE IF NOT EXISTS mpesa_statement_batches (
      id VARCHAR(64) PRIMARY KEY,
      original_filename VARCHAR(1024) NOT NULL,
      stored_filename VARCHAR(1024) NOT NULL,
      status VARCHAR(64) NOT NULL DEFAULT 'needs_review',
      transaction_count INT NOT NULL DEFAULT 0,
      matched_count INT NOT NULL DEFAULT 0,
      warning_count INT NOT NULL DEFAULT 0,
      warnings_json LONGTEXT NOT NULL,
      raw_text_preview LONGTEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_mpesa_batches_created (created_at)
    )
  `);

  await query('create mpesa_transactions table', `
    CREATE TABLE IF NOT EXISTS mpesa_transactions (
      id VARCHAR(64) PRIMARY KEY,
      batch_id VARCHAR(64) NOT NULL,
      row_index INT NOT NULL DEFAULT 0,
      transaction_date DATE NULL,
      completion_time VARCHAR(32) NULL,
      receipt_number VARCHAR(64) NULL,
      details LONGTEXT NOT NULL,
      paid_in DECIMAL(18, 2) NULL,
      withdrawn DECIMAL(18, 2) NULL,
      balance DECIMAL(18, 2) NULL,
      amount DECIMAL(18, 2) NULL,
      direction VARCHAR(16) NOT NULL DEFAULT 'unknown',
      counterparty VARCHAR(512) NULL,
      phone_number VARCHAR(64) NULL,
      transaction_type VARCHAR(64) NOT NULL DEFAULT 'unknown',
      matched_po_id INT NULL,
      matched_po_name VARCHAR(255) NULL,
      match_confidence DECIMAL(7, 2) NULL,
      user_category VARCHAR(255) NULL,
      user_supplier VARCHAR(512) NULL,
      review_status VARCHAR(32) NOT NULL DEFAULT 'new',
      notes LONGTEXT NULL,
      ai_notes LONGTEXT NULL,
      candidates_json LONGTEXT NOT NULL,
      raw_json LONGTEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_mpesa_transactions_batch (batch_id, row_index),
      KEY idx_mpesa_transactions_receipt (receipt_number)
    )
  `);

  await query('create mpesa_category_training_rules table', `
    CREATE TABLE IF NOT EXISTS mpesa_category_training_rules (
      id VARCHAR(64) PRIMARY KEY,
      match_scope VARCHAR(32) NOT NULL DEFAULT 'any',
      match_text VARCHAR(512) NOT NULL,
      category VARCHAR(255) NOT NULL,
      source VARCHAR(32) NOT NULL DEFAULT 'manual',
      sample_text LONGTEXT NULL,
      confidence DECIMAL(7, 4) NOT NULL DEFAULT 1,
      active TINYINT(1) NOT NULL DEFAULT 1,
      hit_count INT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_mpesa_category_training_rule (match_scope, match_text, category),
      KEY idx_mpesa_category_training_rules_active (active, updated_at)
    )
  `);

  await query('create auth_login_challenges table', `
    CREATE TABLE IF NOT EXISTS auth_login_challenges (
      id VARCHAR(64) PRIMARY KEY,
      email VARCHAR(255) NOT NULL,
      code_hash VARCHAR(255) NOT NULL,
      redirect_path VARCHAR(1024) NOT NULL,
      expires_at DATETIME NOT NULL,
      attempts_remaining INT NOT NULL DEFAULT 5,
      consumed_at DATETIME NULL,
      requested_ip VARCHAR(255) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_auth_login_challenges_email (email, created_at)
    )
  `);

  await query('create auth_sessions table', `
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id VARCHAR(64) PRIMARY KEY,
      email VARCHAR(255) NOT NULL,
      role VARCHAR(32) NOT NULL DEFAULT 'user',
      csrf_token VARCHAR(255) NOT NULL,
      user_agent_hash VARCHAR(255) NOT NULL DEFAULT '',
      ip_address VARCHAR(255) NULL,
      expires_at DATETIME NOT NULL,
      revoked_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_auth_sessions_email (email, expires_at)
    )
  `);

  await query('create auth_attempts table', `
    CREATE TABLE IF NOT EXISTS auth_attempts (
      id VARCHAR(64) PRIMARY KEY,
      scope VARCHAR(64) NOT NULL,
      email VARCHAR(255) NULL,
      ip_address VARCHAR(255) NULL,
      success TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_auth_attempts_scope (scope, created_at)
    )
  `);

  await query('create auth_login_events table', `
    CREATE TABLE IF NOT EXISTS auth_login_events (
      id VARCHAR(64) PRIMARY KEY,
      email VARCHAR(255) NULL,
      role VARCHAR(32) NULL,
      event_type VARCHAR(32) NOT NULL,
      auth_method VARCHAR(64) NULL,
      success TINYINT(1) NOT NULL DEFAULT 0,
      ip_address VARCHAR(255) NULL,
      location_label VARCHAR(255) NULL,
      location_source VARCHAR(64) NULL,
      user_agent TEXT NULL,
      detail TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_auth_login_events_created (created_at),
      KEY idx_auth_login_events_email (email, created_at)
    )
  `);

  await query('create auth_approved_users table', `
    CREATE TABLE IF NOT EXISTS auth_approved_users (
      email VARCHAR(255) PRIMARY KEY,
      role VARCHAR(32) NOT NULL DEFAULT 'user',
      apps TEXT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      password_hash VARCHAR(255) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await query('create app user profiles table', `
    CREATE TABLE IF NOT EXISTS app_user_profiles (
      email VARCHAR(255) PRIMARY KEY,
      display_name VARCHAR(255) NOT NULL,
      odoo_employee_id INT NULL,
      photo_url VARCHAR(500) NULL,
      synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await query('create stock product mirror table', `
    CREATE TABLE IF NOT EXISTS stock_product_mirror (
      product_id INT PRIMARY KEY,
      product_name VARCHAR(255) NOT NULL,
      available_qty DECIMAL(16,4) NOT NULL DEFAULT 0,
      free_qty DECIMAL(16,4) NOT NULL DEFAULT 0,
      forecast_qty DECIMAL(16,4) NOT NULL DEFAULT 0,
      incoming_qty DECIMAL(16,4) NOT NULL DEFAULT 0,
      outgoing_qty DECIMAL(16,4) NOT NULL DEFAULT 0,
      warehouse_id INT NULL,
      synced_at DATETIME NULL,
      sync_status VARCHAR(32) NOT NULL DEFAULT 'pending',
      sync_error TEXT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_stock_product_mirror_synced (synced_at),
      KEY idx_stock_product_mirror_status (sync_status)
    )
  `);

  await query('create customer partner mirror table', `
    CREATE TABLE IF NOT EXISTS customer_partner_mirror (
      partner_id INT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255) NULL,
      phone VARCHAR(64) NULL,
      ref VARCHAR(64) NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      synced_at DATETIME NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_customer_partner_name (name),
      KEY idx_customer_partner_ref (ref),
      KEY idx_customer_partner_phone (phone)
    )
  `);

  await query('create staff onboarding applications table', `
    CREATE TABLE IF NOT EXISTS staff_onboarding_applications (
      id VARCHAR(64) PRIMARY KEY,
      full_name VARCHAR(255) NOT NULL,
      personal_email VARCHAR(255) NOT NULL,
      mobile_phone VARCHAR(80) NOT NULL,
      payload_json LONGTEXT NOT NULL,
      odoo_applicant_id INT NULL,
      odoo_employee_id INT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      error_message TEXT NULL,
      submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reviewed_at DATETIME NULL,
      reviewed_by VARCHAR(255) NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY idx_staff_onboarding_odoo_applicant (odoo_applicant_id),
      KEY idx_staff_onboarding_status (status, submitted_at)
    )
  `);

  await query('create board intake queue table', `
    CREATE TABLE IF NOT EXISTS board_intake_queue (
      id VARCHAR(64) PRIMARY KEY,
      product_id INT NOT NULL,
      product_name VARCHAR(255) NOT NULL,
      partner_id INT NOT NULL,
      customer_name VARCHAR(255) NOT NULL,
      quantity DECIMAL(16,4) NOT NULL,
      actor_name VARCHAR(255) NOT NULL,
      actor_email VARCHAR(255) NULL,
      vehicle_registration VARCHAR(100) NULL,
      arrival_date VARCHAR(50) NULL,
      arrival_time VARCHAR(50) NULL,
      gate VARCHAR(50) NULL,
      is_purchase INT NOT NULL DEFAULT 0,
      purchase_order_reference VARCHAR(100) NULL,
      no_backorder TINYINT(1) NOT NULL DEFAULT 0,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      odoo_stock_quantity DECIMAL(16,4) NULL,
      reverted_at DATETIME NULL,
      reverted_by VARCHAR(255) NULL,
      retry_count INT NOT NULL DEFAULT 0,
      last_attempt_at DATETIME NULL,
      next_retry_at DATETIME NULL,
      error_message TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      synced_at DATETIME NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_board_intake_queue_status (status, created_at)
    )
  `);

  await ensureColumn('board_intake_queue', 'vehicle_registration', 'VARCHAR(100) NULL');
  await ensureColumn('board_intake_queue', 'arrival_date', 'VARCHAR(50) NULL');
  await ensureColumn('board_intake_queue', 'arrival_time', 'VARCHAR(50) NULL');
  await ensureColumn('board_intake_queue', 'gate', 'VARCHAR(50) NULL');
  await ensureColumn('board_intake_queue', 'is_purchase', 'INT NOT NULL DEFAULT 0');
  await ensureColumn('board_intake_queue', 'purchase_order_reference', 'VARCHAR(100) NULL');
  await ensureColumn('board_intake_queue', 'no_backorder', 'TINYINT(1) NOT NULL DEFAULT 0');

  await query('create shop floor dashboard snapshots table', `
    CREATE TABLE IF NOT EXISTS shop_floor_dashboard_snapshots (
      user_email VARCHAR(255) PRIMARY KEY,
      payload LONGTEXT NOT NULL,
      synced_at DATETIME NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_sf_snapshots_synced (synced_at)
    )
  `);

  await query('create shop floor shared cache table', `
    CREATE TABLE IF NOT EXISTS shop_floor_shared_cache (
      cache_key VARCHAR(128) PRIMARY KEY,
      payload LONGTEXT NOT NULL,
      synced_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await query('create shop floor pending processes table', `
    CREATE TABLE IF NOT EXISTS shop_floor_pending_processes (
      id VARCHAR(64) PRIMARY KEY,
      process_type VARCHAR(32) NOT NULL DEFAULT 'board_intake',
      mo_id INT NOT NULL,
      mo_name VARCHAR(64) NOT NULL,
      origin VARCHAR(64) NULL,
      partner_id INT NOT NULL,
      partner_name VARCHAR(255) NOT NULL,
      product_id INT NOT NULL,
      product_name VARCHAR(255) NOT NULL,
      qty_needed DECIMAL(16,4) NOT NULL DEFAULT 0,
      qty_reserved DECIMAL(16,4) NOT NULL DEFAULT 0,
      qty_missing DECIMAL(16,4) NOT NULL DEFAULT 0,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      loaded_at DATETIME NULL,
      loaded_by VARCHAR(255) NULL,
      last_synced_at DATETIME NULL,
      is_mo_closed TINYINT(1) NOT NULL DEFAULT 0,
      no_backorder_closed TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_sf_pending_status_partner (status, partner_id),
      KEY idx_sf_pending_mo_product (mo_id, product_id)
    )
  `);

  await query('create shop floor operators table', `
    CREATE TABLE IF NOT EXISTS shop_floor_operators (
      id INT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      job_title VARCHAR(255) NULL,
      department VARCHAR(255) NULL,
      work_email VARCHAR(255) NULL,
      mobile_phone VARCHAR(100) NULL,
      user_id INT NULL,
      user_name VARCHAR(255) NULL,
      photo_url VARCHAR(500) NULL,
      checked_in TINYINT(1) NOT NULL DEFAULT 0,
      checked_out TINYINT(1) NOT NULL DEFAULT 0,
      check_in_time VARCHAR(100) NULL,
      assigned_items_json LONGTEXT NULL,
      priority INT NOT NULL DEFAULT 2,
      active TINYINT(1) NOT NULL DEFAULT 1,
      pin VARCHAR(32) NULL,
      synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_sf_operators_active (active, priority, name),
      KEY idx_sf_operators_email (work_email),
      KEY idx_sf_operators_pin (pin)
    )
  `);

  await query('create shop floor trusted devices table', `
    CREATE TABLE IF NOT EXISTS shop_floor_trusted_devices (
      id VARCHAR(64) PRIMARY KEY,
      token_hash VARCHAR(128) NOT NULL,
      device_label VARCHAR(255) NOT NULL,
      authorized_by VARCHAR(255) NOT NULL,
      ip_address VARCHAR(255) NULL,
      last_ip_address VARCHAR(255) NULL,
      user_agent TEXT NULL,
      is_site_network TINYINT(1) NOT NULL DEFAULT 0,
      revoked TINYINT(1) NOT NULL DEFAULT 0,
      revoked_by VARCHAR(255) NULL,
      revoked_at DATETIME NULL,
      last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_sf_trusted_devices_token (token_hash),
      KEY idx_sf_trusted_devices_revoked (revoked, created_at)
    )
  `);

  await query('create cross company po logs table', `
    CREATE TABLE IF NOT EXISTS cross_company_po_logs (
      id VARCHAR(64) PRIMARY KEY,
      source_po_id INT NOT NULL,
      source_po_name VARCHAR(64) NOT NULL,
      source_company_id INT NOT NULL DEFAULT 1,
      target_company_id INT NOT NULL DEFAULT 3,
      target_po_id INT NULL,
      target_po_name VARCHAR(64) NULL,
      partner_id INT NULL,
      partner_name VARCHAR(255) NULL,
      tax_option VARCHAR(64) NOT NULL DEFAULT 'ETR',
      amount_total DECIMAL(12,2) NULL,
      currency VARCHAR(16) NULL DEFAULT 'KES',
      source_state VARCHAR(32) NULL,
      target_state VARCHAR(32) NULL,
      origin VARCHAR(255) NULL,
      bill_id INT NULL,
      bill_name VARCHAR(64) NULL,
      payment_id INT NULL,
      payment_name VARCHAR(64) NULL,
      action VARCHAR(64) NOT NULL,
      message TEXT NULL,
      moved_at DATETIME NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_cc_po_logs_source (source_po_id),
      KEY idx_cc_po_logs_target (target_po_id),
      KEY idx_cc_po_logs_tax (tax_option, target_company_id)
    )
  `);

  await query('create mpesa extraction jobs table', `
    CREATE TABLE IF NOT EXISTS mpesa_extraction_jobs (
      id VARCHAR(64) PRIMARY KEY,
      batch_id VARCHAR(64) NOT NULL,
      job_type VARCHAR(32) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      original_filename VARCHAR(1024) NOT NULL,
      stored_filename VARCHAR(1024) NOT NULL,
      previous_stored_filename VARCHAR(1024) NULL,
      error_message TEXT NULL,
      transaction_count INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      started_at DATETIME NULL,
      completed_at DATETIME NULL,
      retry_count INT NOT NULL DEFAULT 0,
      next_retry_at DATETIME NULL,
      KEY idx_mpesa_extraction_jobs_status (status, created_at)
    )
  `);

  await query('create invoice extraction jobs table', `
    CREATE TABLE IF NOT EXISTS invoice_extraction_jobs (
      id VARCHAR(64) PRIMARY KEY,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      original_filename VARCHAR(1024) NOT NULL,
      stored_filename VARCHAR(1024) NOT NULL,
      preferred_ocr VARCHAR(64) NOT NULL DEFAULT 'auto',
      stage VARCHAR(128) NOT NULL DEFAULT 'queued',
      progress INT NOT NULL DEFAULT 0,
      result_json LONGTEXT NULL,
      error_message TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      started_at DATETIME NULL,
      completed_at DATETIME NULL,
      retry_count INT NOT NULL DEFAULT 0,
      next_retry_at DATETIME NULL,
      KEY idx_invoice_extraction_jobs_status (status, created_at)
    )
  `);

  await query('create po bill manual jobs table', `
    CREATE TABLE IF NOT EXISTS po_bill_manual_jobs (
      id VARCHAR(64) PRIMARY KEY,
      attachment_id INT NOT NULL,
      purchase_order_search VARCHAR(255) NOT NULL DEFAULT '',
      mode VARCHAR(32) NOT NULL DEFAULT 'review',
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      result_json LONGTEXT NULL,
      error_message TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      started_at DATETIME NULL,
      completed_at DATETIME NULL,
      KEY idx_po_bill_manual_jobs_status (status, created_at)
    )
  `);

  await query('create shop floor validation jobs table', `
    CREATE TABLE IF NOT EXISTS shop_floor_validation_jobs (
      id VARCHAR(64) PRIMARY KEY,
      job_type VARCHAR(32) NOT NULL DEFAULT 'receipt',
      picking_id INT NOT NULL,
      actor_email VARCHAR(128) NOT NULL DEFAULT '',
      actor_name VARCHAR(128) NOT NULL DEFAULT '',
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      error_message TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      started_at DATETIME NULL,
      completed_at DATETIME NULL,
      KEY idx_shop_floor_val_jobs_status (status, created_at),
      KEY idx_shop_floor_val_jobs_picking (picking_id, job_type)
    )
  `);

  await query('create mo board balance logs table', `
    CREATE TABLE IF NOT EXISTS mo_board_balance_logs (
      id VARCHAR(64) PRIMARY KEY,
      mo_id INT NOT NULL,
      mo_name VARCHAR(128) NOT NULL,
      sales_order VARCHAR(128) NOT NULL DEFAULT '',
      partner_id INT NOT NULL DEFAULT 0,
      client_name VARCHAR(255) NOT NULL DEFAULT '',
      product_id INT NOT NULL DEFAULT 0,
      product_name VARCHAR(255) NOT NULL,
      boards_in DOUBLE NOT NULL DEFAULT 0,
      boards_used DOUBLE NOT NULL DEFAULT 0,
      boards_balance DOUBLE NOT NULL DEFAULT 0,
      closed_by VARCHAR(255) NOT NULL DEFAULT '',
      closed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_mo_board_balance_partner (partner_id, sales_order),
      KEY idx_mo_board_balance_mo (mo_id)
    )
  `);

  await query('create board balance transfers table', `
    CREATE TABLE IF NOT EXISTS board_balance_transfers (
      id VARCHAR(64) PRIMARY KEY,
      transfer_type VARCHAR(32) NOT NULL,
      from_partner_id INT NOT NULL DEFAULT 0,
      from_client_name VARCHAR(255) NOT NULL,
      from_sales_order VARCHAR(128) NOT NULL DEFAULT '',
      to_partner_id INT NOT NULL DEFAULT 0,
      to_client_name VARCHAR(255) NOT NULL DEFAULT '',
      to_sales_order VARCHAR(128) NOT NULL DEFAULT '',
      product_id INT NOT NULL DEFAULT 0,
      product_name VARCHAR(255) NOT NULL,
      quantity DOUBLE NOT NULL,
      notes TEXT NULL,
      actor_name VARCHAR(255) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_board_balance_transfers_from (from_partner_id, created_at),
      KEY idx_board_balance_transfers_to (to_partner_id, created_at)
    )
  `);

  await ensureColumn('history', 'computed_signature', 'TEXT NULL');
  await ensureColumn('history', 'stored_signature', 'TEXT NULL');
  await ensureColumn('history', 'signature_comparison', 'VARCHAR(32) NULL');
  await ensureColumn('history', 'send_skipped', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('history', 'signature_written', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('extracted_results', 'pdf_signature', 'TEXT NULL');
  await ensureColumn('auth_sessions', 'role', "VARCHAR(32) NOT NULL DEFAULT 'user'");
  await ensureColumn('auth_sessions', 'apps', 'TEXT NULL');
  await ensureColumn('auth_approved_users', 'password_hash', 'VARCHAR(255) NULL');
  await ensureColumn('auth_approved_users', 'apps', 'TEXT NULL');
  await ensureColumn('scheduler_runtime_state', 'last_checkpoint_at', 'DATETIME NULL');
  await ensureColumn('scheduler_runtime_state', 'stop_requested_at', 'DATETIME NULL');
  await ensureColumn('scheduler_runtime_state', 'last_error_run_id', 'VARCHAR(64) NULL');
  await ensureColumn('scheduler_runtime_state', 'last_error_message', 'TEXT NULL');
  await ensureColumn('mpesa_transactions', 'ai_notes', 'LONGTEXT NULL');
  await ensureColumn('board_intake_queue', 'retry_count', 'INT NOT NULL DEFAULT 0');
  await ensureColumn('board_intake_queue', 'last_attempt_at', 'DATETIME NULL');
  await ensureColumn('board_intake_queue', 'next_retry_at', 'DATETIME NULL');
  await ensureColumn('board_intake_queue', 'reverted_at', 'DATETIME NULL');
  await ensureColumn('board_intake_queue', 'reverted_by', 'VARCHAR(255) NULL');
  await ensureColumn('mpesa_extraction_jobs', 'retry_count', 'INT NOT NULL DEFAULT 0');
  await ensureColumn('mpesa_extraction_jobs', 'next_retry_at', 'DATETIME NULL');
  await ensureColumn('invoice_extraction_jobs', 'retry_count', 'INT NOT NULL DEFAULT 0');
  await ensureColumn('invoice_extraction_jobs', 'next_retry_at', 'DATETIME NULL');
  await ensureColumn('app_user_profiles', 'photo_url', 'VARCHAR(500) NULL');
  await ensureColumn('shop_floor_pending_processes', 'is_mo_closed', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('shop_floor_pending_processes', 'no_backorder_closed', 'TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('shop_floor_operators', 'pin', 'VARCHAR(32) NULL');
  await ensureIndex('shop_floor_operators', 'idx_sf_operators_pin', '`pin`').catch(() => undefined);
  await ensureIndex('board_intake_queue', 'idx_board_intake_arrival', '`arrival_date`').catch(() => undefined);
  await ensureIndex('board_intake_queue', 'idx_board_intake_created', '`created_at`').catch(() => undefined);

  await query('migrate weekly report default hour', `
    UPDATE settings
    SET mail_config_json = REPLACE(mail_config_json, '"hour":8', '"hour":7')
    WHERE id = 1 AND mail_config_json LIKE '%"systemKey":"weekly-shop-floor-report"%' AND mail_config_json LIKE '%"hour":8%'
  `).catch(() => undefined);

  await query('create app_schema_meta table', `
    CREATE TABLE IF NOT EXISTS app_schema_meta (
      id INT PRIMARY KEY,
      schema_hash VARCHAR(64) NOT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  await mysqlExecute(
    pool,
    'Recording MySQL schema hash',
    `
      INSERT INTO app_schema_meta (id, schema_hash)
      VALUES (1, ?)
      ON DUPLICATE KEY UPDATE schema_hash = VALUES(schema_hash), updated_at = CURRENT_TIMESTAMP
    `,
    [currentSchemaHash],
  );
}

export async function ensureDatabase() {
  const config = getRuntimeDatabaseConfig();

  if (ensuredDialect === config.driver) {
    return;
  }

  if (ensureDatabasePromise) {
    await ensureDatabasePromise;
    return;
  }

  ensureDatabasePromise = withDatabaseOperationTimeout(
    `Database initialization (${describeDatabaseConfig(config)})`,
    async () => {
      validateDatabaseConfig(config);

      try {
        console.log('[database] Initializing database', describeDatabaseConfig(config));
        if (config.driver === 'mysql') {
          await ensureMysqlDatabase(config);
        } else {
          await ensureSqliteDatabase(config);
        }
        ensuredDialect = config.driver;
        console.log('[database] Database initialized successfully', describeDatabaseConfig(config));
      } catch (error) {
        ensuredDialect = null;
        if (mysqlPool) {
          await mysqlPool.end().catch(() => undefined);
          mysqlPool = null;
        }
        const diagnostic = describeDatabaseError(error);
        if (diagnostic) {
          console.error('[database] Initialization error detail', diagnostic);
        }
        throw error;
      }
    },
  ).finally(() => {
    ensureDatabasePromise = null;
  });

  await ensureDatabasePromise;
}

export async function closeDatabase(): Promise<void> {
  if (ensureDatabasePromise) {
    await ensureDatabasePromise.catch(() => undefined);
  }

  if (mysqlPool) {
    const pool = mysqlPool;
    mysqlPool = null;
    await pool.end().catch(() => undefined);
  }

  if (sqliteDb) {
    const db = sqliteDb;
    sqliteDb = null;
    await new Promise<void>((resolve) => {
      db.close(() => resolve());
    });
  }

  ensuredDialect = null;
}

export async function queryAll<T extends QueryResultRow>(sql: string, params: SqlParameters = []): Promise<T[]> {
  await ensureDatabase();
  if (getDatabaseDialect() === 'mysql') {
    const pool = await getMysqlPool();
    const [rows] = await mysqlQuery(pool, 'MySQL query', sql, params);
    return rows as T[];
  }

  const db = await getSqliteDb();
  return sqliteAll<T>(db, sql, params);
}

export async function queryOne<T extends QueryResultRow>(
  sql: string,
  params: SqlParameters = [],
): Promise<T | null> {
  const rows = await queryAll<T>(sql, params);
  return rows[0] || null;
}

export async function execute(sql: string, params: SqlParameters = []): Promise<ExecuteResult> {
  await ensureDatabase();
  if (getDatabaseDialect() === 'mysql') {
    const pool = await getMysqlPool();
    const [result] = await mysqlExecute(pool, 'MySQL execute', sql, params);
    const packet = result as { affectedRows?: number; insertId?: number };
    return {
      affectedRows: packet.affectedRows || 0,
      insertId: packet.insertId ?? null,
    };
  }

  const db = await getSqliteDb();
  return sqliteRun(db, sql, params);
}

export async function ensureDatabaseIndexes(): Promise<void> {
  await ensureDatabase();
  const dialect = getDatabaseDialect();
  if (dialect === 'mysql') {
    const pool = await getMysqlPool();
    const mysqlIndexes = [
      { table: 'scheduler_runs', name: 'idx_scheduler_runs_started_at', column: 'started_at' },
      { table: 'po_bill_processed_documents', name: 'idx_po_bill_processed_status', column: 'status, processed_at' },
    ];
    for (const idx of mysqlIndexes) {
      try {
        await pool.query(`CREATE INDEX ${idx.name} ON ${idx.table} (${idx.column})`);
      } catch {
        // Index already exists in MySQL
      }
    }
  } else {
    const db = await getSqliteDb();
    const sqliteIndexes = [
      'CREATE INDEX IF NOT EXISTS idx_scheduler_runs_started_at ON scheduler_runs(started_at)',
      'CREATE INDEX IF NOT EXISTS idx_po_bill_processed_status ON po_bill_processed_documents(status, processed_at)',
    ];
    for (const sql of sqliteIndexes) {
      await sqliteExec(db, sql).catch(() => undefined);
    }
  }
}
