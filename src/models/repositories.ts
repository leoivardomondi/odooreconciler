import { randomUUID } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import {
  AppSettings,
  AuthApprovedUser,
  AuthLoginChallengeEntry,
  AuthLoginEventEntry,
  AuthSessionEntry,
  ConnectionStatus,
  GeminiOAuthConnectionStatus,
  AuthRole,
  AppFeature,
  ExtractedResultEntry,
  HistoryEntry,
  LogEntry,
  MailConfig,
  MpesaPurchaseOrderCandidate,
  MpesaExtractionJob,
  InvoiceExtractionJob,
  PoBillManualJob,
  ShopFloorValidationJob,
  MpesaStatementBatch,
  MpesaTransaction,
  MpesaTransactionExplorerFilters,
  MpesaTransactionExplorerOptions,
  MpesaTransactionExplorerRow,
  OutgoingMailAccount,
  EmailAutomation,
  OdooModelField,
  OdooModelFieldCache,
  PayrollBridgeConfig,
  PoBillProcessedDocumentEntry,
  ProcessedStockItemEntry,
  SchedulerRunEntry,
  SchedulerRuntimeState,
  SentReportLogEntry,
  SignatureComparisonResult,
  ShopFloorFeatureFlags,
  ShopFloorFeatureKey,
  PendingShopFloorProcess,
  PendingShopFloorProcessStatus,
  CrossCompanyPoLogEntry,
} from './types';
import { execute, getDatabaseDialect, queryAll, queryOne } from './db';
import { decryptSecret, encryptSecret } from '../utils/crypto';
import {
  createEmptyFieldMappings,
  createDefaultMailConfig,
  DEFAULT_AI_EXTRACTION_CONFIG,
  DEFAULT_PARSER_CONFIG,
  DEFAULT_PO_BILL_SCHEDULER_CONFIG,
  DEFAULT_SCHEDULER_CONFIG,
  DEFAULT_STOCK_CONFIG,
  normalizeBoardLogRecipients,
  safeJsonParse,
} from '../utils/helpers';
import { appDateTimeFromNow, appDateTime } from '../utils/dateTime';
import { env } from '../utils/env';
import { clampShopFloorReportingDate, isExcludedFromBoardLogs, isExcludedFromOperators, normalizeShopFloorReportingStartDate } from '../utils/shopFloorReporting';

function nowMinusMinutesIso(windowMinutes: number): string {
  return appDateTimeFromNow(-Math.max(1, windowMinutes) * 60 * 1000);
}

function getSchedulerLockStaleMinutes() {
  const configuredMinutes = Number(env.SCHEDULER_LOCK_STALE_MINUTES || 8);
  return Number.isFinite(configuredMinutes) && configuredMinutes > 0 ? Math.min(15, configuredMinutes) : 8;
}

function getSchedulerLockStaleMs() {
  return getSchedulerLockStaleMinutes() * 60 * 1000;
}

const SCHEDULER_MAX_RUN_DURATION_MINUTES = 25;
function getSchedulerMaxRunDurationMs() {
  return SCHEDULER_MAX_RUN_DURATION_MINUTES * 60 * 1000;
}

function buildStaleRunTimeoutSummary(context: Record<string, unknown>, reasonLabel: string) {
  const currentAttachmentId = Number(context.currentAttachmentId || 0);
  const currentAttachmentName = String(context.currentAttachmentName || '').trim();
  if (currentAttachmentId > 0) {
    return `Scheduler run timed out or was interrupted while processing Finance document ${currentAttachmentName || `#${currentAttachmentId}`} (#${currentAttachmentId}) (${reasonLabel}).`;
  }

  const currentOrderId = Number(context.currentOrderId || 0);
  const currentOrderName = String(context.currentOrderName || '').trim();
  const currentStage = String(context.currentStage || '').trim();
  if (currentOrderId > 0 || currentOrderName) {
    const orderLabel = currentOrderName || `#${currentOrderId}`;
    const stageSuffix = currentStage ? ` at stage ${currentStage}` : '';
    return `Scheduler run timed out or was interrupted while processing Sales Order ${orderLabel}${stageSuffix} (${reasonLabel}).`;
  }

  return `Scheduler run timed out or was interrupted (${reasonLabel}).`;
}

type SettingsRow = {
  odoo_base_url: string;
  odoo_database: string;
  odoo_username: string;
  odoo_api_key_encrypted: string;
  odoo_shop_floor_password_encrypted: string;
  field_mapping_json: string;
  parser_config_json: string;
  ai_config_json: string;
  scheduler_config_json: string;
  stock_config_json: string;
  mail_config_json: string | null;
  payroll_bridge_config_json: string | null;
  connection_status: ConnectionStatus;
  connection_checked_at: string | null;
  connection_message: string | null;
  connection_version: string | null;
  updated_at: string | null;
};

export interface StoredGeminiOAuthCredentials {
  refreshToken: string;
  accessToken: string;
  accessTokenExpiresAt: number;
  email: string;
  scopes: string[];
  connectedAt: string;
}

interface StoredGeminiOAuthClient {
  clientId: string;
  clientSecret: string;
}

function readStoredGeminiOAuthCredentials(payload: Record<string, unknown>): StoredGeminiOAuthCredentials | null {
  const encrypted = typeof payload.geminiOAuth === 'string' ? payload.geminiOAuth : '';
  if (!encrypted) return null;

  try {
    const parsed = JSON.parse(decryptSecret(encrypted)) as Partial<StoredGeminiOAuthCredentials>;
    if (!parsed.refreshToken) return null;
    return {
      refreshToken: String(parsed.refreshToken),
      accessToken: String(parsed.accessToken || ''),
      accessTokenExpiresAt: Number(parsed.accessTokenExpiresAt || 0),
      email: String(parsed.email || ''),
      scopes: Array.isArray(parsed.scopes) ? parsed.scopes.map(String) : [],
      connectedAt: String(parsed.connectedAt || ''),
    };
  } catch (error) {
    console.warn(
      '[settings] Stored Gemini OAuth credentials could not be decrypted. Reconnect Google Gemini using the current APP_ENCRYPTION_KEY.',
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

function readStoredGeminiOAuthClient(payload: Record<string, unknown>): StoredGeminiOAuthClient | null {
  const encrypted = typeof payload.geminiOAuthClient === 'string' ? payload.geminiOAuthClient : '';
  if (!encrypted) return null;

  try {
    const parsed = JSON.parse(decryptSecret(encrypted)) as Partial<StoredGeminiOAuthClient>;
    if (!parsed.clientId && !parsed.clientSecret) return null;
    return {
      clientId: String(parsed.clientId || ''),
      clientSecret: String(parsed.clientSecret || ''),
    };
  } catch (error) {
    console.warn(
      '[settings] Stored Gemini OAuth client credentials could not be decrypted. Re-save them from AI settings using the current APP_ENCRYPTION_KEY.',
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

function buildGeminiOAuthStatus(
  rawAi: Record<string, unknown>,
  encryptedKeysPayload: Record<string, unknown>,
): GeminiOAuthConnectionStatus {
  const rawStatus = (rawAi.geminiOAuth || {}) as Partial<GeminiOAuthConnectionStatus>;
  const credentials = readStoredGeminiOAuthCredentials(encryptedKeysPayload);
  const client = readStoredGeminiOAuthClient(encryptedKeysPayload);
  const clientId = client?.clientId || String(rawStatus.clientId || '') || env.GOOGLE_GEMINI_OAUTH_CLIENT_ID.trim();
  const hasClientSecret = Boolean(client?.clientSecret || env.GOOGLE_GEMINI_OAUTH_CLIENT_SECRET.trim());
  return {
    connected: Boolean(credentials?.refreshToken),
    email: credentials?.email || String(rawStatus.email || ''),
    projectId: String(rawStatus.projectId || env.GOOGLE_GEMINI_PROJECT_ID || ''),
    connectedAt: credentials?.connectedAt || (rawStatus.connectedAt ? String(rawStatus.connectedAt) : null),
    clientId,
    hasClientSecret,
  };
}

async function getSettingsRow(): Promise<SettingsRow> {
  let row: SettingsRow | null = null;
  try {
    row = await queryOne<SettingsRow>(
      `
        SELECT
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
          mail_config_json,
          payroll_bridge_config_json,
          connection_status,
          connection_checked_at,
          connection_message,
          connection_version,
          updated_at
        FROM settings
        WHERE id = 1
      `,
    );
  } catch (_error) {
    row = await queryOne<SettingsRow>(
      `
        SELECT
          odoo_base_url,
          odoo_database,
          odoo_username,
          odoo_api_key_encrypted,
          field_mapping_json,
          parser_config_json,
          ai_config_json,
          scheduler_config_json,
          stock_config_json,
          mail_config_json,
          payroll_bridge_config_json,
          connection_status,
          connection_checked_at,
          connection_message,
          connection_version,
          updated_at
        FROM settings
        WHERE id = 1
      `,
    );
    if (row) {
      row.odoo_shop_floor_password_encrypted = '';
    }
  }

  if (!row) {
    throw new Error('Application settings row is missing.');
  }

  return row;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringValue(value: unknown, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function booleanValue(value: unknown, fallback: boolean) {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    return value === 'true' || value === 'on' || value === '1';
  }

  return fallback;
}

function positiveNumberValue(value: unknown, fallback: number) {
  const parsed = Number(value || '');
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function nonNegativeNumberValue(value: unknown, fallback: number) {
  const parsed = Number(value || '');
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function decryptMailPassword(encrypted: string, accountLabel: string) {
  if (!encrypted) {
    return '';
  }

  try {
    return decryptSecret(encrypted);
  } catch (error) {
    console.warn(
      `[settings] Stored SMTP password for ${accountLabel || 'mail account'} could not be decrypted. Re-save Outgoing Mail settings using the current APP_ENCRYPTION_KEY.`,
      error instanceof Error ? error.message : error,
    );
    return '';
  }
}

export function readMailConfig(mailConfigJson: string | null): MailConfig {
  const defaults = createDefaultMailConfig();
  const raw = safeJsonParse<Record<string, unknown>>(mailConfigJson, {});
  const rawAccounts = Array.isArray(raw.accounts) ? raw.accounts : [];
  const sourceAccounts = rawAccounts.length ? rawAccounts : defaults.accounts;
  const accounts = sourceAccounts.map((entry, index): OutgoingMailAccount => {
    const rawAccount = asRecord(entry);
    const fallbackAccount = defaults.accounts[index] || {
      label: index === 0 ? 'Primary' : `Account ${index + 1}`,
      username: '',
      password: '',
      fromEmail: '',
      fromName: defaults.accounts[0]?.fromName || 'Urban Vibe Access',
      enabled: false,
    };
    const label = stringValue(rawAccount.label, fallbackAccount.label || `Account ${index + 1}`);
    const encryptedPassword = stringValue(rawAccount.passwordEncrypted, '');
    const plainPassword = stringValue(rawAccount.password, fallbackAccount.password || '');

    return {
      label,
      username: stringValue(rawAccount.username, fallbackAccount.username).trim(),
      password: encryptedPassword ? decryptMailPassword(encryptedPassword, label) : plainPassword,
      fromEmail: stringValue(rawAccount.fromEmail, fallbackAccount.fromEmail).trim(),
      fromName: stringValue(rawAccount.fromName, fallbackAccount.fromName || 'Urban Vibe Access').trim(),
      enabled: booleanValue(rawAccount.enabled, fallbackAccount.enabled),
    };
  });

  const resolved: MailConfig = {
    transport: 'smtp',
    fallbackTransport: 'none',
    host: stringValue(raw.host, defaults.host).trim(),
    port: positiveNumberValue(raw.port, defaults.port),
    secure: booleanValue(raw.secure, defaults.secure),
    requireTls: booleanValue(raw.requireTls, defaults.requireTls),
    ignoreTls: booleanValue(raw.ignoreTls, defaults.ignoreTls),
    tlsRejectUnauthorized: booleanValue(raw.tlsRejectUnauthorized, defaults.tlsRejectUnauthorized),
    connectionTimeoutMs: positiveNumberValue(raw.connectionTimeoutMs, defaults.connectionTimeoutMs),
    greetingTimeoutMs: positiveNumberValue(raw.greetingTimeoutMs, defaults.greetingTimeoutMs),
    socketTimeoutMs: positiveNumberValue(raw.socketTimeoutMs, defaults.socketTimeoutMs),
    testRecipient: stringValue(raw.testRecipient, defaults.testRecipient || '').trim(),
    accounts,
    automations: (() => {
      const BUILT_IN_SYSTEM_KEYS = [
        'shop-floor-reminders',
        'weekly-shop-floor-report',
        'mpesa-review',
        'mo-overtime',
        'mo-stock-shortage-report',
      ] as const;

      const rawList = Array.isArray(raw.automations) ? raw.automations : defaults.automations;
      const result: EmailAutomation[] = [];
      const seenSystemKeys = new Set<string>();
      const seenIds = new Set<string>();

      for (let index = 0; index < rawList.length; index++) {
        const item = asRecord(rawList[index]);
        const rawSystemKey = stringValue(item.systemKey, '').trim();
        const rawId = stringValue(item.id, '').trim();
        const rawName = stringValue(item.name, '').trim();

        // Infer systemKey if missing from item.id or item.name
        let systemKey: EmailAutomation['systemKey'] = 'custom';
        if (BUILT_IN_SYSTEM_KEYS.includes(rawSystemKey as any)) {
          systemKey = rawSystemKey as EmailAutomation['systemKey'];
        } else if (BUILT_IN_SYSTEM_KEYS.includes(rawId as any)) {
          systemKey = rawId as EmailAutomation['systemKey'];
        } else if (/mo.*shortage|stock.*shortage/i.test(rawName) || /mo-stock-shortage/i.test(rawId)) {
          systemKey = 'mo-stock-shortage-report';
        } else if (/weekly.*report|shop.*floor.*report/i.test(rawName) || /weekly-shop-floor-report/i.test(rawId)) {
          systemKey = 'weekly-shop-floor-report';
        } else if (/task.*reminder|shop.*floor.*reminder/i.test(rawName) || /shop-floor-reminders/i.test(rawId)) {
          systemKey = 'shop-floor-reminders';
        } else if (/mpesa|m-pesa/i.test(rawName) || /mpesa-review/i.test(rawId)) {
          systemKey = 'mpesa-review';
        } else if (/overtime/i.test(rawName) || /mo-overtime/i.test(rawId)) {
          systemKey = 'mo-overtime';
        }

        // Deduplication: Built-in system automations can only exist ONCE
        if (systemKey !== 'custom') {
          if (seenSystemKeys.has(systemKey)) {
            // Already have this built-in automation; skip duplicate card
            continue;
          }
          seenSystemKeys.add(systemKey);
        }

        const fallback = defaults.automations.find((d) => d.systemKey === systemKey);
        const id = stringValue(rawId, fallback?.id || `custom-${index + 1}`);

        // Custom automations must have unique IDs
        if (systemKey === 'custom' && seenIds.has(id)) {
          continue;
        }
        seenIds.add(id);

        const frequency = stringValue(item.frequency, fallback?.frequency || 'daily') as EmailAutomation['frequency'];

        result.push({
          id,
          name: stringValue(item.name, fallback?.name || `Email ${index + 1}`),
          systemKey,
          enabled: booleanValue(item.enabled, fallback?.enabled ?? false),
          frequency: ['hourly', 'daily', 'weekly'].includes(frequency) ? frequency : 'daily',
          interval: positiveNumberValue(item.interval, fallback?.interval || 1),
          dayOfWeek: Math.min(6, Math.max(0, Number(item.dayOfWeek ?? fallback?.dayOfWeek ?? 1))),
          hour: systemKey === 'weekly-shop-floor-report' && (Number(item.hour) === 8 || item.hour === undefined || item.hour === null)
            ? 7
            : Math.min(23, Math.max(0, Number(item.hour ?? fallback?.hour ?? 7))),
          recipients: stringValue(item.recipients, fallback?.recipients || '').trim(),
          subject: stringValue(item.subject, fallback?.subject || '').trim(),
          body: stringValue(item.body, fallback?.body || ''),
          lastSentAt: stringValue(item.lastSentAt, ''),
        });
      }

      // Ensure any missing built-in system automations are appended once
      for (const def of defaults.automations) {
        if (def.systemKey !== 'custom' && !seenSystemKeys.has(def.systemKey)) {
          result.push(def);
          seenSystemKeys.add(def.systemKey);
        }
      }

      return result;
    })(),
    shopFloorReportingStartDate: normalizeShopFloorReportingStartDate(
      stringValue(raw.shopFloorReportingStartDate, defaults.shopFloorReportingStartDate),
    ),
  };

  const normalizedHost = resolved.host.toLowerCase();
  if (normalizedHost === 'smtp.zoho.com' && resolved.port === 465) {
    return {
      ...resolved,
      transport: 'smtp',
      fallbackTransport: 'none',
      secure: true,
      requireTls: false,
      ignoreTls: false,
    };
  }

  if (normalizedHost === 'smtp.zoho.com' && resolved.port === 587) {
    return {
      ...resolved,
      transport: 'smtp',
      fallbackTransport: 'none',
      secure: false,
      requireTls: true,
      ignoreTls: false,
    };
  }

  return resolved;
}

function buildStoredMailConfig(mail: MailConfig) {
  return {
    ...mail,
    accounts: mail.accounts.map((account) => ({
      label: account.label,
      username: account.username,
      fromEmail: account.fromEmail,
      fromName: account.fromName,
      enabled: account.enabled,
      passwordEncrypted: account.password ? encryptSecret(account.password) : '',
    })),
  };
}

function defaultPayrollBridgeConfig(): PayrollBridgeConfig {
  return {
    url: env.PAYROLL_BRIDGE_URL || '',
    token: env.PAYROLL_BRIDGE_TOKEN || '',
    source: env.PAYROLL_ADVANCE_SOURCE || 'app.urbanvibeinteriordesign.co.ke',
    autoCreatePayRun: booleanValue(env.PAYROLL_AUTO_CREATE_PAYRUN, false),
    salaryStructure: env.PAYROLL_SALARY_STRUCTURE || 'All',
    payRunNameTemplate: env.PAYROLL_PAY_RUN_NAME_TEMPLATE || '{monthName} {year}',
  };
}

function decryptPayrollBridgeToken(encrypted: string) {
  if (!encrypted) {
    return '';
  }

  try {
    return decryptSecret(encrypted);
  } catch (error) {
    console.warn(
      '[settings] Stored payroll bridge token could not be decrypted. Re-save Payroll Bridge settings using the current APP_ENCRYPTION_KEY.',
      error instanceof Error ? error.message : error,
    );
    return '';
  }
}

function readPayrollBridgeConfig(payrollBridgeConfigJson: string | null): PayrollBridgeConfig {
  const defaults = defaultPayrollBridgeConfig();
  const raw = safeJsonParse<Record<string, unknown>>(payrollBridgeConfigJson, {});
  const encryptedToken = stringValue(raw.tokenEncrypted, '');
  const hasStoredToken =
    Object.prototype.hasOwnProperty.call(raw, 'tokenEncrypted') ||
    Object.prototype.hasOwnProperty.call(raw, 'token');
  const plainToken = hasStoredToken ? stringValue(raw.token, '') : defaults.token;

  return {
    url: stringValue(raw.url, defaults.url).trim(),
    token: encryptedToken ? decryptPayrollBridgeToken(encryptedToken) : plainToken,
    source: stringValue(raw.source, defaults.source).trim() || defaults.source,
    autoCreatePayRun: booleanValue(raw.autoCreatePayRun, defaults.autoCreatePayRun),
    salaryStructure: stringValue(raw.salaryStructure, defaults.salaryStructure).trim() || 'All',
    payRunNameTemplate:
      stringValue(raw.payRunNameTemplate, defaults.payRunNameTemplate).trim() ||
      '{monthName} {year}',
  };
}

function buildStoredPayrollBridgeConfig(payrollBridge: PayrollBridgeConfig) {
  return {
    url: payrollBridge.url,
    source: payrollBridge.source,
    autoCreatePayRun: payrollBridge.autoCreatePayRun,
    salaryStructure: payrollBridge.salaryStructure,
    payRunNameTemplate: payrollBridge.payRunNameTemplate,
    tokenEncrypted: payrollBridge.token ? encryptSecret(payrollBridge.token) : '',
  };
}

export async function getSettings(): Promise<AppSettings> {
  const row = await getSettingsRow();
  const rawFieldMappings = safeJsonParse<Record<string, string>>(row.field_mapping_json, {});
  const fieldMappings = {
    ...createEmptyFieldMappings(),
    ...rawFieldMappings,
    logField: rawFieldMappings.logField ?? rawFieldMappings.processingLogField ?? '',
    processedAtField: rawFieldMappings.processedAtField ?? rawFieldMappings.lastProcessedAtField ?? '',
    attachmentNameField: rawFieldMappings.attachmentNameField ?? rawFieldMappings.lastAttachmentNameField ?? '',
    signatureField: rawFieldMappings.signatureField ?? '',
  };
  const parser = {
    ...DEFAULT_PARSER_CONFIG,
    ...safeJsonParse(row.parser_config_json, {}),
  };
  const rawAi = safeJsonParse<Partial<typeof DEFAULT_AI_EXTRACTION_CONFIG>>(row.ai_config_json, {});
  const encryptedKeysPayload = safeJsonParse<Record<string, unknown>>(
    (rawAi as Record<string, unknown>).apiKeysEncryptedJson as string,
    {},
  );
  const encryptedApiKeys = (encryptedKeysPayload.providers || encryptedKeysPayload) as Record<string, string>;
  const encryptedNvidiaModelKeys = (encryptedKeysPayload.nvidiaModels || {}) as Record<string, string>;
  const geminiOAuth = buildGeminiOAuthStatus(rawAi as Record<string, unknown>, encryptedKeysPayload);
  const rawAiOcr = ((rawAi as Record<string, unknown>).ocr || {}) as Partial<typeof DEFAULT_AI_EXTRACTION_CONFIG.ocr> & {
    apiKeyEncrypted?: string;
  };
  const aiApiKeys = { ...DEFAULT_AI_EXTRACTION_CONFIG.apiKeys };

  (Object.keys(aiApiKeys) as Array<keyof typeof aiApiKeys>).forEach((key) => {
    const encrypted = encryptedApiKeys[key];
    if (!encrypted) {
      aiApiKeys[key] = '';
      return;
    }

    try {
      aiApiKeys[key] = decryptSecret(encrypted);
    } catch (error) {
      console.warn(
        `[settings] Stored ${key} AI API key could not be decrypted. Re-save AI settings using the current APP_ENCRYPTION_KEY.`,
        error instanceof Error ? error.message : error,
      );
      aiApiKeys[key] = '';
    }
  });
  const nvidiaModelKeys: Record<string, string> = {};
  for (const [model, encrypted] of Object.entries(encryptedNvidiaModelKeys)) {
    if (!encrypted) continue;
    try {
      nvidiaModelKeys[model] = decryptSecret(encrypted);
    } catch (error) {
      console.warn(
        `[settings] Stored NVIDIA model API key for ${model} could not be decrypted.`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  let aiOcrApiKey = '';
  if (rawAiOcr.apiKeyEncrypted) {
    try {
      aiOcrApiKey = decryptSecret(rawAiOcr.apiKeyEncrypted);
    } catch (error) {
      console.warn(
        '[settings] Stored NVIDIA OCR API key could not be decrypted. Re-save OCR settings using the current APP_ENCRYPTION_KEY.',
        error instanceof Error ? error.message : error,
      );
    }
  }
  const ai = {
    ...DEFAULT_AI_EXTRACTION_CONFIG,
    ...rawAi,
    enabled: Boolean(rawAi.enabled),
    provider: rawAi.provider || DEFAULT_AI_EXTRACTION_CONFIG.provider,
    confidenceThreshold: Number(rawAi.confidenceThreshold || DEFAULT_AI_EXTRACTION_CONFIG.confidenceThreshold),
    maxImages: Number(rawAi.maxImages || DEFAULT_AI_EXTRACTION_CONFIG.maxImages),
    apiKeys: aiApiKeys,
    nvidiaModelKeys,
    geminiOAuth,
    ocr: {
      ...DEFAULT_AI_EXTRACTION_CONFIG.ocr,
      ...rawAiOcr,
      enabled: Boolean(rawAiOcr.enabled),
      provider: rawAiOcr.provider || DEFAULT_AI_EXTRACTION_CONFIG.ocr.provider,
      model: String(rawAiOcr.model || DEFAULT_AI_EXTRACTION_CONFIG.ocr.model)
        .replace('nvidia/nemoretriever-ocr-v1', 'nvidia/nemotron-ocr-v2')
        .replace('nvidia/nemotron-ocr-v1', 'nvidia/nemotron-ocr-v2'),
      endpoint: String(rawAiOcr.endpoint || DEFAULT_AI_EXTRACTION_CONFIG.ocr.endpoint)
        .replace('nvidia/nemoretriever-ocr-v1', 'nvidia/nemotron-ocr-v2')
        .replace('nvidia/nemotron-ocr-v1', 'nvidia/nemotron-ocr-v2')
        .replace(/\/v1\/infer$/, ''),
      // The same NVIDIA API key can authorize both invoice AI and OCR.
      // Keep the dedicated OCR key as an override, but do not require users
      // to store an identical NVIDIA key twice.
      apiKey: aiOcrApiKey || aiApiKeys.nvidia,
    },
  };
  const rawScheduler = safeJsonParse<Record<string, unknown>>(row.scheduler_config_json, {});
  const scheduler = {
    ...DEFAULT_SCHEDULER_CONFIG,
    ...rawScheduler,
  };
  delete (scheduler as Record<string, unknown>).poBillScheduler;
  const poBillScheduler = {
    ...DEFAULT_PO_BILL_SCHEDULER_CONFIG,
    ...(rawScheduler.poBillScheduler as Record<string, unknown> | undefined),
  };
  const stock = {
    ...DEFAULT_STOCK_CONFIG,
    ...safeJsonParse(row.stock_config_json, {}),
  };
  const mail = readMailConfig(row.mail_config_json);
  const payrollBridge = readPayrollBridgeConfig(row.payroll_bridge_config_json);
  let odooApiKey = '';
  let odooShopFloorPassword = '';

  if (row.odoo_api_key_encrypted) {
    try {
      odooApiKey = decryptSecret(row.odoo_api_key_encrypted);
    } catch (error) {
      console.warn(
        '[settings] Stored Odoo API key could not be decrypted. Re-save the Odoo credentials in Settings using the current APP_ENCRYPTION_KEY.',
        error instanceof Error ? error.message : error,
      );
    }
  }
  if (row.odoo_shop_floor_password_encrypted) {
    try {
      odooShopFloorPassword = decryptSecret(row.odoo_shop_floor_password_encrypted);
    } catch (error) {
      console.warn(
        '[settings] Stored Odoo Shop Floor web password could not be decrypted. Re-save it in Settings using the current APP_ENCRYPTION_KEY.',
        error instanceof Error ? error.message : error,
      );
    }
  }

  return {
    odoo: {
      baseUrl: row.odoo_base_url || env.ODOO_BASE_URL || '',
      database: row.odoo_database || env.ODOO_DATABASE || '',
      username: row.odoo_username || env.ODOO_USERNAME || '',
      apiKey: odooApiKey || env.ODOO_API_KEY || '',
      shopFloorPassword: odooShopFloorPassword,
    },
    fieldMappings,
    parser: {
      ...parser,
      postChatterOnSuccess: Boolean(parser.postChatterOnSuccess),
    },
    ai,
    scheduler: {
      ...scheduler,
      enabled: Boolean(scheduler.enabled),
      useInProcessInterval: Boolean(scheduler.useInProcessInterval),
      intervalMinutes: Number(scheduler.intervalMinutes || DEFAULT_SCHEDULER_CONFIG.intervalMinutes),
      batchSize: Number(scheduler.batchSize || DEFAULT_SCHEDULER_CONFIG.batchSize),
    },
    poBillScheduler: {
      ...poBillScheduler,
      enabled: Boolean(poBillScheduler.enabled),
      useInProcessInterval: Boolean(poBillScheduler.useInProcessInterval),
      intervalMinutes: Number(
        poBillScheduler.intervalMinutes || DEFAULT_PO_BILL_SCHEDULER_CONFIG.intervalMinutes,
      ),
      batchSize: Number(poBillScheduler.batchSize || DEFAULT_PO_BILL_SCHEDULER_CONFIG.batchSize),
      fromDate: String(poBillScheduler.fromDate || DEFAULT_PO_BILL_SCHEDULER_CONFIG.fromDate) === '2026-01-01 00:00:00'
        ? DEFAULT_PO_BILL_SCHEDULER_CONFIG.fromDate
        : String(poBillScheduler.fromDate || DEFAULT_PO_BILL_SCHEDULER_CONFIG.fromDate),
      cronToken: String(poBillScheduler.cronToken || ''),
      maxRetryAttempts: positiveNumberValue(
        poBillScheduler.maxRetryAttempts,
        DEFAULT_PO_BILL_SCHEDULER_CONFIG.maxRetryAttempts,
      ),
      transientRetryHours: positiveNumberValue(
        poBillScheduler.transientRetryHours,
        DEFAULT_PO_BILL_SCHEDULER_CONFIG.transientRetryHours,
      ),
      retryBackoffHours: Array.isArray(poBillScheduler.retryBackoffHours)
        ? poBillScheduler.retryBackoffHours.map(Number).filter((value) => Number.isFinite(value) && value > 0)
        : DEFAULT_PO_BILL_SCHEDULER_CONFIG.retryBackoffHours,
      stableSkipRetryDays: Number(poBillScheduler.stableSkipRetryDays) === 14
        ? 0
        : nonNegativeNumberValue(
          poBillScheduler.stableSkipRetryDays,
          DEFAULT_PO_BILL_SCHEDULER_CONFIG.stableSkipRetryDays,
        ),
    },
    stock: {
      locationId: String(stock.locationId || ''),
      locationName: String(stock.locationName || ''),
      warehouseId: String(stock.warehouseId || ''),
      pickingTypeId: String(stock.pickingTypeId || ''),
      missingSoAlertUserLogin: String(stock.missingSoAlertUserLogin || ''),
      missingComponentAlertUserLogin: String(stock.missingComponentAlertUserLogin || ''),
      boardLogNotificationEmail: normalizeBoardLogRecipients(
        String(stock.boardLogNotificationEmail || DEFAULT_STOCK_CONFIG.boardLogNotificationEmail || ''),
      ),
    },
    mail,
    payrollBridge,
    connection: {
      status: row.connection_status || 'not_configured',
      checkedAt: row.connection_checked_at,
      message: row.connection_message,
      version: row.connection_version,
    },
    updatedAt: row.updated_at,
  };
}

export async function saveSettings(input: {
  baseUrl: string;
  database: string;
  username: string;
  apiKey: string;
  keepExistingApiKey?: boolean;
  clearStoredApiKey?: boolean;
  shopFloorPassword?: string;
  keepExistingShopFloorPassword?: boolean;
  clearStoredShopFloorPassword?: boolean;
  fieldMappings?: Record<string, string>;
  parser?: Record<string, unknown>;
  ai?: Record<string, unknown>;
  scheduler?: Record<string, unknown>;
  poBillScheduler?: Record<string, unknown>;
  stock?: Record<string, unknown>;
  mail?: MailConfig;
  payrollBridge?: PayrollBridgeConfig;
  keepExistingPayrollBridgeToken?: boolean;
  clearPayrollBridgeToken?: boolean;
}) {
  const existing = await getSettings();
  const existingRow = await getSettingsRow();
  const existingRawAi = safeJsonParse<Record<string, unknown>>(existingRow.ai_config_json, {});
  const existingEncryptedKeysPayload = safeJsonParse<Record<string, unknown>>(
    String(existingRawAi.apiKeysEncryptedJson || ''),
    {},
  );
  const existingGeminiOAuthClient = readStoredGeminiOAuthClient(existingEncryptedKeysPayload);
  const nextApiKey = input.clearStoredApiKey
    ? (input.apiKey || '')
    : input.keepExistingApiKey && !input.apiKey
      ? existing.odoo.apiKey
      : input.apiKey || '';
  const nextShopFloorPassword = input.clearStoredShopFloorPassword
    ? (input.shopFloorPassword || '')
    : input.shopFloorPassword
      ? input.shopFloorPassword
      : input.keepExistingShopFloorPassword === false
        ? ''
        : existing.odoo.shopFloorPassword || '';
  const fieldMappings = {
    ...createEmptyFieldMappings(),
    ...existing.fieldMappings,
    ...input.fieldMappings,
  };
  const parser = {
    ...existing.parser,
    ...input.parser,
  };
  const submittedAi = input.ai || {};
  const submittedAiKeys = (submittedAi.apiKeys || {}) as Record<string, string>;
  const clearAiKeys = (submittedAi.clearApiKeys || {}) as Record<string, unknown>;
  const submittedNvidiaModelKeys = (submittedAi.nvidiaModelKeys || {}) as Record<string, string>;
  const clearNvidiaModelKeys = (submittedAi.clearNvidiaModelKeys || {}) as Record<string, unknown>;
  const aiApiKeys = { ...existing.ai.apiKeys };
  (Object.keys(aiApiKeys) as Array<keyof typeof aiApiKeys>).forEach((key) => {
    if (clearAiKeys[key]) {
      aiApiKeys[key] = '';
      return;
    }
    const submitted = submittedAiKeys[key]?.trim();
    if (submitted) {
      aiApiKeys[key] = submitted;
    }
  });
  const nvidiaModelKeys = { ...(existing.ai.nvidiaModelKeys || {}) };
  for (const model of new Set([...Object.keys(nvidiaModelKeys), ...Object.keys(submittedNvidiaModelKeys)])) {
    if (clearNvidiaModelKeys[model]) {
      delete nvidiaModelKeys[model];
      continue;
    }
    const submitted = submittedNvidiaModelKeys[model]?.trim();
    if (submitted) nvidiaModelKeys[model] = submitted;
  }
  const encryptedProviderKeys = (Object.keys(aiApiKeys) as Array<keyof typeof aiApiKeys>).reduce<Record<string, string>>(
    (accumulator, key) => {
      accumulator[key] = aiApiKeys[key] ? encryptSecret(aiApiKeys[key]) : '';
      return accumulator;
    },
    {},
  );
  const encryptedNvidiaModelKeys = Object.entries(nvidiaModelKeys).reduce<Record<string, string>>(
    (accumulator, [model, key]) => {
      if (key) accumulator[model] = encryptSecret(key);
      return accumulator;
    },
    {},
  );
  const encryptedAiPayload: Record<string, unknown> = {
    providers: encryptedProviderKeys,
    nvidiaModels: encryptedNvidiaModelKeys,
  };
  const submittedGeminiClientId = String(submittedAi.geminiOAuthClientId || '').trim();
  const submittedGeminiClientSecret = String(submittedAi.geminiOAuthClientSecret || '').trim();
  const nextGeminiClientId = submittedAi.clearGeminiOAuthClientId
    ? ''
    : submittedGeminiClientId || existingGeminiOAuthClient?.clientId || env.GOOGLE_GEMINI_OAUTH_CLIENT_ID.trim();
  const nextGeminiClientSecret = submittedAi.clearGeminiOAuthClientSecret
    ? ''
    : submittedGeminiClientSecret || existingGeminiOAuthClient?.clientSecret || env.GOOGLE_GEMINI_OAUTH_CLIENT_SECRET.trim();
  if (nextGeminiClientId || nextGeminiClientSecret) {
    encryptedAiPayload.geminiOAuthClient = encryptSecret(JSON.stringify({
      clientId: nextGeminiClientId,
      clientSecret: nextGeminiClientSecret,
    } satisfies StoredGeminiOAuthClient));
  } else if (
    !submittedAi.clearGeminiOAuthClientId &&
    !submittedAi.clearGeminiOAuthClientSecret &&
    typeof existingEncryptedKeysPayload.geminiOAuthClient === 'string' &&
    existingEncryptedKeysPayload.geminiOAuthClient
  ) {
    encryptedAiPayload.geminiOAuthClient = existingEncryptedKeysPayload.geminiOAuthClient;
  }
  if (typeof existingEncryptedKeysPayload.geminiOAuth === 'string' && existingEncryptedKeysPayload.geminiOAuth) {
    encryptedAiPayload.geminiOAuth = existingEncryptedKeysPayload.geminiOAuth;
  }
  const ai = {
    ...existing.ai,
    ...submittedAi,
    nvidiaModelKeys,
    ocr: {
      ...existing.ai.ocr,
      ...((submittedAi.ocr || {}) as Record<string, unknown>),
      apiKeyEncrypted: ((submittedAi.ocr || {}) as Record<string, unknown>).clearApiKey
        ? ''
        : ((submittedAi.ocr || {}) as Record<string, string>).apiKey?.trim()
          ? encryptSecret(((submittedAi.ocr || {}) as Record<string, string>).apiKey.trim())
          : existing.ai.ocr.apiKey
            ? encryptSecret(existing.ai.ocr.apiKey)
            : '',
    },
    apiKeysEncryptedJson: JSON.stringify(encryptedAiPayload),
  };
  delete (ai as Record<string, unknown>).apiKeys;
  delete (ai as Record<string, unknown>).clearApiKeys;
  delete (ai as Record<string, unknown>).geminiOAuthClientId;
  delete (ai as Record<string, unknown>).geminiOAuthClientSecret;
  delete (ai as Record<string, unknown>).clearGeminiOAuthClientId;
  delete (ai as Record<string, unknown>).clearGeminiOAuthClientSecret;
  delete (ai as Record<string, unknown>).nvidiaModelKeys;
  delete (ai as Record<string, unknown>).clearNvidiaModelKeys;
  delete ((ai as Record<string, unknown>).ocr as Record<string, unknown>).apiKey;
  delete ((ai as Record<string, unknown>).ocr as Record<string, unknown>).clearApiKey;
  const scheduler = {
    ...existing.scheduler,
    ...input.scheduler,
    poBillScheduler: {
      ...existing.poBillScheduler,
      ...input.poBillScheduler,
    },
  };
  const stock = {
    ...existing.stock,
    ...input.stock,
    boardLogNotificationEmail: normalizeBoardLogRecipients(
      String((input.stock as Record<string, unknown> | undefined)?.boardLogNotificationEmail ?? existing.stock.boardLogNotificationEmail ?? ''),
    ),
  };
  const mail = input.mail
    ? {
        ...existing.mail,
        ...input.mail,
        accounts: input.mail.accounts,
      }
    : existing.mail;
  const payrollBridge = input.payrollBridge
    ? {
        ...existing.payrollBridge,
        ...input.payrollBridge,
        token: input.clearPayrollBridgeToken
          ? ''
          : input.payrollBridge.token || (input.keepExistingPayrollBridgeToken ? existing.payrollBridge.token : ''),
      }
    : existing.payrollBridge;

  try {
    await execute(
      `
        UPDATE settings
        SET
          odoo_base_url = ?,
          odoo_database = ?,
          odoo_username = ?,
          odoo_api_key_encrypted = ?,
          odoo_shop_floor_password_encrypted = ?,
          field_mapping_json = ?,
          parser_config_json = ?,
          ai_config_json = ?,
          scheduler_config_json = ?,
          stock_config_json = ?,
          mail_config_json = ?,
          payroll_bridge_config_json = ?,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = 1
      `,
      [
        input.baseUrl,
        input.database,
        input.username,
        encryptSecret(nextApiKey),
        nextShopFloorPassword ? encryptSecret(nextShopFloorPassword) : '',
        JSON.stringify(fieldMappings),
        JSON.stringify(parser),
        JSON.stringify(ai),
        JSON.stringify(scheduler),
        JSON.stringify(stock),
        JSON.stringify(buildStoredMailConfig(mail)),
        JSON.stringify(buildStoredPayrollBridgeConfig(payrollBridge)),
      ],
    );
  } catch (_err) {
    await execute(
      `
        UPDATE settings
        SET
          odoo_base_url = ?,
          odoo_database = ?,
          odoo_username = ?,
          odoo_api_key_encrypted = ?,
          field_mapping_json = ?,
          parser_config_json = ?,
          ai_config_json = ?,
          scheduler_config_json = ?,
          stock_config_json = ?,
          mail_config_json = ?,
          payroll_bridge_config_json = ?,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = 1
      `,
      [
        input.baseUrl,
        input.database,
        input.username,
        encryptSecret(nextApiKey),
        JSON.stringify(fieldMappings),
        JSON.stringify(parser),
        JSON.stringify(ai),
        JSON.stringify(scheduler),
        JSON.stringify(stock),
        JSON.stringify(buildStoredMailConfig(mail)),
        JSON.stringify(buildStoredPayrollBridgeConfig(payrollBridge)),
      ],
    );
  }

  return getSettings();
}

export async function getGeminiOAuthCredentials(): Promise<StoredGeminiOAuthCredentials | null> {
  const row = await getSettingsRow();
  const rawAi = safeJsonParse<Record<string, unknown>>(row.ai_config_json, {});
  const encryptedKeysPayload = safeJsonParse<Record<string, unknown>>(
    String(rawAi.apiKeysEncryptedJson || ''),
    {},
  );
  return readStoredGeminiOAuthCredentials(encryptedKeysPayload);
}

export async function getGeminiOAuthClientConfig(): Promise<{ clientId: string; clientSecret: string } | null> {
  const row = await getSettingsRow();
  const rawAi = safeJsonParse<Record<string, unknown>>(row.ai_config_json, {});
  const encryptedKeysPayload = safeJsonParse<Record<string, unknown>>(
    String(rawAi.apiKeysEncryptedJson || ''),
    {},
  );
  return readStoredGeminiOAuthClient(encryptedKeysPayload);
}

export async function saveGeminiOAuthCredentials(input: {
  refreshToken: string;
  accessToken: string;
  accessTokenExpiresAt: number;
  email: string;
  scopes: string[];
  projectId: string;
}): Promise<void> {
  const row = await getSettingsRow();
  const rawAi = safeJsonParse<Record<string, unknown>>(row.ai_config_json, {});
  const encryptedKeysPayload = safeJsonParse<Record<string, unknown>>(
    String(rawAi.apiKeysEncryptedJson || ''),
    {},
  );
  const credentials: StoredGeminiOAuthCredentials = {
    refreshToken: input.refreshToken,
    accessToken: input.accessToken,
    accessTokenExpiresAt: input.accessTokenExpiresAt,
    email: input.email,
    scopes: input.scopes,
    connectedAt: new Date().toISOString(),
  };
  encryptedKeysPayload.geminiOAuth = encryptSecret(JSON.stringify(credentials));
  rawAi.apiKeysEncryptedJson = JSON.stringify(encryptedKeysPayload);
  rawAi.geminiOAuth = {
    connected: true,
    email: input.email,
    projectId: input.projectId,
    connectedAt: credentials.connectedAt,
    clientId: readStoredGeminiOAuthClient(encryptedKeysPayload)?.clientId || '',
    hasClientSecret: Boolean(readStoredGeminiOAuthClient(encryptedKeysPayload)?.clientSecret),
  } satisfies GeminiOAuthConnectionStatus;

  await execute(
    'UPDATE settings SET ai_config_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
    [JSON.stringify(rawAi)],
  );
}

export async function updateGeminiOAuthAccessToken(input: {
  accessToken: string;
  accessTokenExpiresAt: number;
}): Promise<void> {
  const credentials = await getGeminiOAuthCredentials();
  if (!credentials) {
    throw new Error('Google Gemini is not connected.');
  }

  const row = await getSettingsRow();
  const rawAi = safeJsonParse<Record<string, unknown>>(row.ai_config_json, {});
  const encryptedKeysPayload = safeJsonParse<Record<string, unknown>>(
    String(rawAi.apiKeysEncryptedJson || ''),
    {},
  );
  encryptedKeysPayload.geminiOAuth = encryptSecret(JSON.stringify({
    ...credentials,
    accessToken: input.accessToken,
    accessTokenExpiresAt: input.accessTokenExpiresAt,
  } satisfies StoredGeminiOAuthCredentials));
  rawAi.apiKeysEncryptedJson = JSON.stringify(encryptedKeysPayload);
  await execute(
    'UPDATE settings SET ai_config_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
    [JSON.stringify(rawAi)],
  );
}

export async function clearGeminiOAuthCredentials(): Promise<void> {
  const row = await getSettingsRow();
  const rawAi = safeJsonParse<Record<string, unknown>>(row.ai_config_json, {});
  const encryptedKeysPayload = safeJsonParse<Record<string, unknown>>(
    String(rawAi.apiKeysEncryptedJson || ''),
    {},
  );
  delete encryptedKeysPayload.geminiOAuth;
  rawAi.apiKeysEncryptedJson = JSON.stringify(encryptedKeysPayload);
  const currentStatus = (rawAi.geminiOAuth || {}) as Partial<GeminiOAuthConnectionStatus>;
  const client = readStoredGeminiOAuthClient(encryptedKeysPayload);
  rawAi.geminiOAuth = {
    connected: false,
    email: '',
    projectId: String(currentStatus.projectId || env.GOOGLE_GEMINI_PROJECT_ID || ''),
    connectedAt: null,
    clientId: client?.clientId || String(currentStatus.clientId || ''),
    hasClientSecret: Boolean(client?.clientSecret),
  } satisfies GeminiOAuthConnectionStatus;

  await execute(
    'UPDATE settings SET ai_config_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
    [JSON.stringify(rawAi)],
  );
}

export async function getCachedModelFields(modelName: string): Promise<OdooModelFieldCache> {
  const row = await queryOne<{
    model_name: string;
    fields_json: string;
    fetched_at: string | null;
  }>(
    `
      SELECT model_name, fields_json, fetched_at
      FROM odoo_model_fields_cache
      WHERE model_name = ?
    `,
    [modelName],
  );

  if (!row) {
    return {
      modelName,
      fields: [],
      fetchedAt: null,
    };
  }

  return {
    modelName: row.model_name,
    fields: safeJsonParse(row.fields_json, []),
    fetchedAt: row.fetched_at,
  };
}

export async function saveCachedModelFields(modelName: string, fields: OdooModelField[]) {
  const dialect = getDatabaseDialect();
  if (dialect === 'mysql') {
    await execute(
      `
        INSERT INTO odoo_model_fields_cache (model_name, fields_json, fetched_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON DUPLICATE KEY UPDATE
          fields_json = VALUES(fields_json),
          fetched_at = CURRENT_TIMESTAMP
      `,
      [modelName, JSON.stringify(fields)],
    );
  } else {
    await execute(
      `
        INSERT INTO odoo_model_fields_cache (model_name, fields_json, fetched_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(model_name) DO UPDATE SET
          fields_json = excluded.fields_json,
          fetched_at = CURRENT_TIMESTAMP
      `,
      [modelName, JSON.stringify(fields)],
    );
  }

  return getCachedModelFields(modelName);
}

export async function clearCachedModelFields(): Promise<number> {
  const result = await execute('DELETE FROM odoo_model_fields_cache');
  return result.affectedRows;
}

function mapSchedulerRun(row: {
  id: string;
  status: SchedulerRunEntry['status'];
  trigger_source: SchedulerRunEntry['trigger'];
  started_at: unknown;
  finished_at: unknown;
  scanned_count: number;
  processed_count: number;
  skipped_count: number;
  failed_count: number;
  summary: string | null;
  error_message: string | null;
  context_json: string;
}): SchedulerRunEntry {
  return {
    id: row.id,
    status: row.status,
    trigger: row.trigger_source,
    startedAt: formatDbDateString(row.started_at) || String(row.started_at || ''),
    finishedAt: formatDbDateString(row.finished_at),
    scannedCount: Number(row.scanned_count || 0),
    processedCount: Number(row.processed_count || 0),
    skippedCount: Number(row.skipped_count || 0),
    failedCount: Number(row.failed_count || 0),
    summary: row.summary,
    errorMessage: row.error_message,
    context: safeJsonParse(row.context_json, {}),
  };
}

export async function insertSchedulerRun(entry: Partial<SchedulerRunEntry> & { status: SchedulerRunEntry['status']; trigger: SchedulerRunEntry['trigger'] }) {
  const id = uuidv4();
  const now = appDateTime();
  await execute(
    `
      INSERT INTO scheduler_runs (
        id, status, trigger_source, started_at, finished_at, scanned_count, processed_count, skipped_count, failed_count, summary, error_message, context_json
      )
      VALUES (?, ?, ?, ?, CASE WHEN ? = 1 THEN ? ELSE NULL END, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      id,
      entry.status,
      entry.trigger,
      now,
      entry.status === 'skipped' ? 1 : 0,
      now,
      Number(entry.scannedCount || 0),
      Number(entry.processedCount || 0),
      Number(entry.skippedCount || 0),
      Number(entry.failedCount || 0),
      entry.summary || null,
      entry.errorMessage || null,
      JSON.stringify(entry.context || {}),
    ],
  );
  return getSchedulerRunById(id);
}

export async function updateSchedulerRun(id: string, patch: Partial<SchedulerRunEntry> & { finished?: boolean }) {
  const current = await getSchedulerRunById(id);
  const now = appDateTime();
  await execute(
    `
      UPDATE scheduler_runs
      SET
        status = ?,
        scanned_count = ?,
        processed_count = ?,
        skipped_count = ?,
        failed_count = ?,
        summary = ?,
        error_message = ?,
        context_json = ?,
        finished_at = CASE WHEN ? = 1 THEN ? ELSE finished_at END
      WHERE id = ?
    `,
    [
      patch.status ?? current.status,
      patch.scannedCount ?? current.scannedCount,
      patch.processedCount ?? current.processedCount,
      patch.skippedCount ?? current.skippedCount,
      patch.failedCount ?? current.failedCount,
      patch.summary ?? current.summary,
      patch.errorMessage ?? current.errorMessage,
      JSON.stringify(patch.context ?? current.context),
      patch.finished ? 1 : 0,
      now,
      id,
    ],
  );
  return getSchedulerRunById(id);
}

export async function getSchedulerRunById(id: string): Promise<SchedulerRunEntry> {
  const row = await queryOne<{
    id: string;
    status: SchedulerRunEntry['status'];
    trigger_source: SchedulerRunEntry['trigger'];
    started_at: string;
    finished_at: string | null;
    scanned_count: number;
    processed_count: number;
    skipped_count: number;
    failed_count: number;
    summary: string | null;
    error_message: string | null;
    context_json: string;
  }>(
    `
      SELECT
        id, status, trigger_source, started_at, finished_at,
        scanned_count, processed_count, skipped_count, failed_count,
        summary, error_message, context_json
      FROM scheduler_runs
      WHERE id = ?
    `,
    [id],
  );

  if (!row) {
    throw new Error(`Scheduler run ${id} was not found.`);
  }

  return mapSchedulerRun(row);
}

export async function getRecentSchedulerRuns(limit = 10): Promise<SchedulerRunEntry[]> {
  const rows = await queryAll<{
    id: string;
    status: SchedulerRunEntry['status'];
    trigger_source: SchedulerRunEntry['trigger'];
    started_at: string;
    finished_at: string | null;
    scanned_count: number;
    processed_count: number;
    skipped_count: number;
    failed_count: number;
    summary: string | null;
    error_message: string | null;
    context_json: string;
  }>(
    `
      SELECT
        id, status, trigger_source, started_at, finished_at,
        scanned_count, processed_count, skipped_count, failed_count,
        summary, error_message, context_json
      FROM scheduler_runs
      ORDER BY started_at DESC, id DESC
      LIMIT ?
    `,
    [limit],
  );
  return rows.map(mapSchedulerRun);
}

export async function getRecentDashboardSchedulerRuns(limit = 10): Promise<SchedulerRunEntry[]> {
  const fetchLimit = Math.max(limit * 4, 40);
  const allRecent = await getRecentSchedulerRuns(fetchLimit);
  const activeOrSubstantive: SchedulerRunEntry[] = [];
  const skippedFallback: SchedulerRunEntry[] = [];

  for (const run of allRecent) {
    const isThrottleOrWindowSkip =
      run.status === 'skipped' &&
      run.scannedCount === 0 &&
      /skipped to avoid bulk odoo calls|skipped outside allowed time window|is disabled/i.test(String(run.summary || ''));

    if (!isThrottleOrWindowSkip) {
      activeOrSubstantive.push(run);
    } else {
      skippedFallback.push(run);
    }
  }

  return [...activeOrSubstantive, ...skippedFallback].slice(0, limit);
}

function formatDbDateString(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    if (!Number.isFinite(val.getTime())) return null;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${val.getFullYear()}-${pad(val.getMonth() + 1)}-${pad(val.getDate())} ${pad(val.getHours())}:${pad(val.getMinutes())}:${pad(val.getSeconds())}`;
  }
  if (typeof val === 'string' && val.trim()) return val.trim();
  return null;
}

function mapSchedulerRuntimeState(row: {
  lock_run_id: string | null;
  lock_acquired_at: unknown;
  stop_requested_at: unknown;
  last_successful_run_id: string | null;
  last_successful_finished_at: unknown;
  last_checkpoint_at: unknown;
  last_error_run_id: string | null;
  last_error_message: string | null;
  updated_at: unknown;
}): SchedulerRuntimeState {
  return {
    lockRunId: row.lock_run_id,
    lockAcquiredAt: formatDbDateString(row.lock_acquired_at),
    stopRequestedAt: formatDbDateString(row.stop_requested_at),
    lastSuccessfulRunId: row.last_successful_run_id,
    lastSuccessfulFinishedAt: formatDbDateString(row.last_successful_finished_at),
    lastCheckpointAt: formatDbDateString(row.last_checkpoint_at),
    lastErrorRunId: row.last_error_run_id,
    lastErrorMessage: row.last_error_message,
    updatedAt: formatDbDateString(row.updated_at),
  };
}

export async function getSchedulerRuntimeState(): Promise<SchedulerRuntimeState> {
  const row = await queryOne<{
    lock_run_id: string | null;
    lock_acquired_at: string | null;
    stop_requested_at: string | null;
    last_successful_run_id: string | null;
    last_successful_finished_at: string | null;
    last_checkpoint_at: string | null;
    last_error_run_id: string | null;
    last_error_message: string | null;
    updated_at: string | null;
  }>(
    `
      SELECT
        lock_run_id,
        lock_acquired_at,
        stop_requested_at,
        last_successful_run_id,
        last_successful_finished_at,
        last_checkpoint_at,
        last_error_run_id,
        last_error_message,
        updated_at
      FROM scheduler_runtime_state
      WHERE id = 1
    `,
  );

  if (!row) {
    throw new Error('Scheduler runtime state row is missing.');
  }

  return mapSchedulerRuntimeState(row);
}

function parseAppTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (value instanceof Date) {
    const pad = (n: number) => String(n).padStart(2, '0');
    const wallClock = `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}+03:00`;
    const parsedWall = Date.parse(wallClock);
    return Number.isFinite(parsedWall) ? parsedWall : value.getTime();
  }
  const trimmed = String(value).trim();
  if (!trimmed) return 0;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)) {
    const parsedEat = Date.parse(`${trimmed.replace(' ', 'T')}+03:00`);
    if (Number.isFinite(parsedEat)) return parsedEat;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function acquireSchedulerRunLock(runId: string): Promise<boolean> {
  const current = await getSchedulerRuntimeState();
  const acquiredAt = parseAppTimestampMs(current.lockAcquiredAt);
  const isStale = !acquiredAt || acquiredAt < Date.now() - getSchedulerLockStaleMs();

  if (current.lockRunId && !isStale) {
    return false;
  }

  const now = appDateTime();
  if (current.lockRunId && isStale) {
    await execute(
      `
        UPDATE scheduler_runtime_state
        SET
          lock_run_id = NULL,
          lock_acquired_at = NULL,
          stop_requested_at = NULL,
          updated_at = ?
        WHERE id = 1
      `,
      [now],
    );
  }

  const result = await execute(
    `
      UPDATE scheduler_runtime_state
      SET
        lock_run_id = ?,
        lock_acquired_at = ?,
        stop_requested_at = NULL,
        updated_at = ?
      WHERE id = 1
        AND (lock_run_id IS NULL OR lock_run_id = ? OR lock_acquired_at IS NULL)
    `,
    [runId, now, now, runId],
  );

  return result.affectedRows > 0;
}

export async function markOrphanedStartedRunsAsFailed() {
  const staleMinutes = getSchedulerLockStaleMinutes();
  const staleMs = getSchedulerLockStaleMs();
  const maxRunMs = getSchedulerMaxRunDurationMs();
  const staleCutoff = appDateTimeFromNow(-staleMs);
  const currentRuntime = await getSchedulerRuntimeState();
  const startedRuns = await queryAll<{
    id: string;
    started_at: string | null;
    context_json: string | null;
  }>(
    `
      SELECT id, started_at, context_json
      FROM scheduler_runs
      WHERE status = 'started'
    `,
  );

  const nowMs = Date.now();
  const staleThresholdMs = nowMs - staleMs;
  const maxRunThresholdMs = nowMs - maxRunMs;
  const lockAcquiredMs = parseAppTimestampMs(currentRuntime.lockAcquiredAt);
  const activeLockHeartbeatFresh = Boolean(
    currentRuntime.lockRunId && lockAcquiredMs > 0 && lockAcquiredMs > staleThresholdMs,
  );

  const orphanedRuns: Array<{
    row: (typeof startedRuns)[number];
    reasonLabel: string;
  }> = [];

  for (const row of startedRuns) {
    const startedMs = parseAppTimestampMs(row.started_at);
    const exceededMaxDuration = startedMs > 0 && startedMs <= maxRunThresholdMs;
    if (currentRuntime.lockRunId === row.id) {
      if (exceededMaxDuration) {
        orphanedRuns.push({
          row,
          reasonLabel: `exceeded ${SCHEDULER_MAX_RUN_DURATION_MINUTES}-minute maximum runtime`,
        });
      } else if (!activeLockHeartbeatFresh) {
        orphanedRuns.push({
          row,
          reasonLabel: `lock heartbeat expired after ${staleMinutes} minutes`,
        });
      }
      continue;
    }

    if ((startedMs > 0 && startedMs <= staleThresholdMs) || (row.started_at && row.started_at <= staleCutoff)) {
      orphanedRuns.push({
        row,
        reasonLabel: `orphaned without active lock after ${staleMinutes} minutes`,
      });
    }
  }

  const now = appDateTime();
  for (const { row: orphan, reasonLabel } of orphanedRuns) {
    let context: Record<string, unknown> = {};
    try {
      context = orphan.context_json ? JSON.parse(orphan.context_json) : {};
    } catch {
      context = {};
    }

    const currentAttachmentId = Number(context.currentAttachmentId || 0);
    const currentAttachmentName = String(context.currentAttachmentName || '').trim();
    const summary = buildStaleRunTimeoutSummary(context, reasonLabel);

    if (currentAttachmentId > 0) {
      await upsertPoBillProcessedDocument({
        attachmentId: currentAttachmentId,
        attachmentName: currentAttachmentName || `Attachment #${currentAttachmentId}`,
        status: 'failed',
        mode: 'auto',
        summary,
      }).catch(() => undefined);
    }

    await execute(
      `
        UPDATE scheduler_runs
        SET
          status = 'failed',
          summary = ?,
          error_message = ?,
          finished_at = ?
        WHERE id = ? AND status = 'started'
      `,
      [summary, summary, now, orphan.id],
    );
  }
}

export async function clearStaleSchedulerRunLock(): Promise<SchedulerRuntimeState | null> {
  const current = await getSchedulerRuntimeState();
  const acquiredAt = parseAppTimestampMs(current.lockAcquiredAt);
  let activeRunStartedAt = 0;

  if (!current.lockRunId) {
    await markOrphanedStartedRunsAsFailed();
    return null;
  }

  const activeRun = await queryOne<{
    id: string;
    status: SchedulerRunEntry['status'];
    started_at: unknown;
    finished_at: string | null;
    context_json: string | null;
  }>(
    `
      SELECT id, status, started_at, finished_at, context_json
      FROM scheduler_runs
      WHERE id = ?
    `,
    [current.lockRunId],
  );

  if (activeRun?.started_at) {
    activeRunStartedAt = parseAppTimestampMs(activeRun.started_at);
  }
  const staleMinutes = getSchedulerLockStaleMinutes();
  const nowMs = Date.now();
  const staleThresholdMs = nowMs - getSchedulerLockStaleMs();
  const maxRunThresholdMs = nowMs - getSchedulerMaxRunDurationMs();
  const heartbeatExpired = !acquiredAt || acquiredAt < staleThresholdMs;
  const maxDurationExceeded = activeRunStartedAt > 0 && activeRunStartedAt <= maxRunThresholdMs;
  const isStale = Boolean(current.lockRunId) && (heartbeatExpired || maxDurationExceeded);

  const runIsNotActive = !activeRun || activeRun.status !== 'started' || Boolean(activeRun.finished_at);

  if (!isStale && !runIsNotActive) {
    await markOrphanedStartedRunsAsFailed();
    return null;
  }

  const now = appDateTime();
  if (activeRun && activeRun.status === 'started') {
    let context: Record<string, unknown> = {};
    try {
      context = activeRun.context_json ? JSON.parse(activeRun.context_json) : {};
    } catch {
      context = {};
    }
    const currentAttachmentId = Number(context.currentAttachmentId || 0);
    const currentAttachmentName = String(context.currentAttachmentName || '').trim();
    const reasonLabel = maxDurationExceeded
      ? `exceeded ${SCHEDULER_MAX_RUN_DURATION_MINUTES}-minute maximum runtime`
      : `lock heartbeat expired after ${staleMinutes} minutes`;
    const summary = buildStaleRunTimeoutSummary(context, reasonLabel);

    if (currentAttachmentId > 0) {
      await upsertPoBillProcessedDocument({
        attachmentId: currentAttachmentId,
        attachmentName: currentAttachmentName || `Attachment #${currentAttachmentId}`,
        status: 'failed',
        mode: 'auto',
        summary,
      }).catch(() => undefined);
    }

    await execute(
      `
        UPDATE scheduler_runs
        SET
          status = 'failed',
          summary = ?,
          error_message = ?,
          finished_at = ?
        WHERE id = ? AND status = 'started'
      `,
      [summary, summary, now, activeRun.id],
    );
  }

  await execute(
    `
      UPDATE scheduler_runtime_state
      SET
        lock_run_id = NULL,
        lock_acquired_at = NULL,
        stop_requested_at = NULL,
        updated_at = ?
      WHERE id = 1 AND lock_run_id = ?
    `,
    [now, current.lockRunId],
  );

  await markOrphanedStartedRunsAsFailed();

  return current;
}


export async function touchSchedulerRunLock(runId: string) {
  const now = appDateTime();
  await execute(
    `
      UPDATE scheduler_runtime_state
      SET
        lock_acquired_at = ?,
        updated_at = ?
      WHERE id = 1 AND lock_run_id = ?
    `,
    [now, now, runId],
  );
}

export async function releaseSchedulerRunLock(runId: string) {
  const now = appDateTime();
  await execute(
    `
      UPDATE scheduler_runtime_state
      SET
        lock_run_id = NULL,
        lock_acquired_at = NULL,
        stop_requested_at = NULL,
        updated_at = ?
      WHERE id = 1 AND lock_run_id = ?
    `,
    [now, runId],
  );
}

export async function requestSchedulerStop(runId: string | null) {
  if (!runId) {
    return false;
  }

  const now = appDateTime();
  const result = await execute(
    `
      UPDATE scheduler_runtime_state
      SET
        stop_requested_at = ?,
        updated_at = ?
      WHERE id = 1 AND lock_run_id = ?
    `,
    [now, now, runId],
  );

  return result.affectedRows > 0;
}

export async function markSchedulerRunSucceeded(runId: string, checkpointAt: string | null) {
  const now = appDateTime();
  await execute(
    `
      UPDATE scheduler_runtime_state
      SET
        last_successful_run_id = ?,
        last_successful_finished_at = ?,
        last_checkpoint_at = COALESCE(?, last_checkpoint_at),
        last_error_run_id = NULL,
        last_error_message = NULL,
        updated_at = ?
      WHERE id = 1
    `,
    [runId, now, checkpointAt, now],
  );
}

export async function markSchedulerRunFailed(runId: string, message: string) {
  const now = appDateTime();
  await execute(
    `
      UPDATE scheduler_runtime_state
      SET
        last_error_run_id = ?,
        last_error_message = ?,
        updated_at = ?
      WHERE id = 1
    `,
    [runId, message, now],
  );
}

export async function updateConnectionStatus(
  status: ConnectionStatus,
  message: string | null,
  version: string | null = null,
) {
  await execute(
    `
      UPDATE settings
      SET
        connection_status = ?,
        connection_checked_at = CURRENT_TIMESTAMP,
        connection_message = ?,
        connection_version = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = 1
    `,
    [status, message, version],
  );
}

function mapMpesaBatchRow(row: {
  id: string;
  original_filename: string;
  stored_filename: string;
  status: MpesaStatementBatch['status'];
  transaction_count: number;
  matched_count: number;
  new_count?: number | string | null;
  needs_followup_count?: number | string | null;
  warning_count: number;
  warnings_json: string;
  raw_text_preview: string;
  created_at: string;
  updated_at: string;
}): MpesaStatementBatch {
  return {
    id: row.id,
    originalFilename: row.original_filename,
    storedFilename: row.stored_filename,
    status: row.status,
    transactionCount: Number(row.transaction_count || 0),
    matchedCount: Number(row.matched_count || 0),
    newCount: Number(row.new_count || 0),
    needsFollowupCount: Number(row.needs_followup_count || 0),
    warningCount: Number(row.warning_count || 0),
    warnings: safeJsonParse(row.warnings_json, [] as string[]),
    rawTextPreview: row.raw_text_preview || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMpesaExtractionJobRow(row: {
  id: string;
  batch_id: string;
  job_type: MpesaExtractionJob['jobType'];
  status: MpesaExtractionJob['status'];
  original_filename: string;
  stored_filename: string;
  previous_stored_filename: string | null;
  error_message: string | null;
  transaction_count: number | string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
  retry_count: number | string;
  next_retry_at: string | null;
}): MpesaExtractionJob {
  return {
    id: row.id,
    batchId: row.batch_id,
    jobType: row.job_type,
    status: row.status,
    originalFilename: row.original_filename,
    storedFilename: row.stored_filename,
    previousStoredFilename: row.previous_stored_filename,
    errorMessage: row.error_message,
    transactionCount: row.transaction_count === null ? null : Number(row.transaction_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    retryCount: Number(row.retry_count || 0),
    nextRetryAt: row.next_retry_at,
  };
}

function mapInvoiceExtractionJobRow(row: {
  id: string;
  status: InvoiceExtractionJob['status'];
  original_filename: string;
  stored_filename: string;
  preferred_ocr: string;
  stage: string;
  progress: number | string;
  result_json: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
  retry_count: number | string;
  next_retry_at: string | null;
}): InvoiceExtractionJob {
  return {
    id: row.id,
    status: row.status,
    originalFilename: row.original_filename,
    storedFilename: row.stored_filename,
    preferredOcr: row.preferred_ocr,
    stage: row.stage,
    progress: Number(row.progress || 0),
    result: row.result_json ? safeJsonParse(row.result_json, null) : null,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    retryCount: Number(row.retry_count || 0),
    nextRetryAt: row.next_retry_at,
  };
}

function mapPoBillManualJobRow(row: {
  id: string;
  attachment_id: number | string;
  purchase_order_search: string;
  mode: PoBillManualJob['mode'];
  status: PoBillManualJob['status'];
  result_json: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}): PoBillManualJob {
  return {
    id: row.id,
    attachmentId: Number(row.attachment_id),
    purchaseOrderSearch: row.purchase_order_search || '',
    mode: row.mode,
    status: row.status,
    result: row.result_json ? safeJsonParse(row.result_json, null) : null,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function mapShopFloorValidationJobRow(row: {
  id: string;
  job_type: ShopFloorValidationJob['jobType'];
  picking_id: number | string;
  actor_email: string;
  actor_name: string;
  status: ShopFloorValidationJob['status'];
  error_message: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}): ShopFloorValidationJob {
  return {
    id: row.id,
    jobType: row.job_type,
    pickingId: Number(row.picking_id),
    actorEmail: row.actor_email || '',
    actorName: row.actor_name || '',
    status: row.status,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function mapMpesaTransactionRow(row: {
  id: string;
  batch_id: string;
  row_index: number;
  transaction_date: string | null;
  completion_time: string | null;
  receipt_number: string | null;
  details: string;
  paid_in: number | string | null;
  withdrawn: number | string | null;
  balance: number | string | null;
  amount: number | string | null;
  direction: MpesaTransaction['direction'];
  counterparty: string | null;
  phone_number: string | null;
  transaction_type: string;
  matched_po_id: number | null;
  matched_po_name: string | null;
  match_confidence: number | string | null;
  user_category: string | null;
  user_supplier: string | null;
  review_status: MpesaTransaction['reviewStatus'];
  notes: string | null;
  ai_notes: string | null;
  candidates_json: string;
  raw_json: string;
  created_at: string;
  updated_at: string;
}): MpesaTransaction {
  const parseNullableNumber = (value: number | string | null) => {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  return {
    id: row.id,
    batchId: row.batch_id,
    rowIndex: Number(row.row_index || 0),
    transactionDate: row.transaction_date,
    completionTime: row.completion_time,
    receiptNumber: row.receipt_number,
    details: row.details || '',
    paidIn: parseNullableNumber(row.paid_in),
    withdrawn: parseNullableNumber(row.withdrawn),
    balance: parseNullableNumber(row.balance),
    amount: parseNullableNumber(row.amount),
    direction: row.direction || 'unknown',
    counterparty: row.counterparty,
    phoneNumber: row.phone_number,
    transactionType: row.transaction_type || 'unknown',
    matchedPoId: row.matched_po_id === null ? null : Number(row.matched_po_id),
    matchedPoName: row.matched_po_name,
    matchConfidence: parseNullableNumber(row.match_confidence),
    userCategory: row.user_category,
    userSupplier: row.user_supplier,
    reviewStatus: row.review_status || 'new',
    notes: row.notes,
    aiNotes: row.ai_notes,
    candidates: safeJsonParse(row.candidates_json, [] as MpesaPurchaseOrderCandidate[]),
    raw: safeJsonParse(row.raw_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMpesaTransactionExplorerRow(
  row: Parameters<typeof mapMpesaTransactionRow>[0] & {
    effective_category: string | null;
    batch_original_filename: string;
    batch_stored_filename: string;
    batch_created_at: string;
  },
): MpesaTransactionExplorerRow {
  const transaction = mapMpesaTransactionRow(row);

  return {
    ...transaction,
    effectiveCategory: row.effective_category || transaction.userCategory || transaction.transactionType || 'unknown',
    batchOriginalFilename: row.batch_original_filename,
    batchStoredFilename: row.batch_stored_filename,
    batchCreatedAt: row.batch_created_at,
  };
}

type MpesaTransactionDraft = Omit<MpesaTransaction, 'id' | 'batchId' | 'createdAt' | 'updatedAt'>;

function normalizeMpesaDateKey(value: string | null | undefined) {
  const raw = String(value || '').trim();
  if (!raw) {
    return '';
  }

  const isoMatch = raw.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const textDateMatch = raw.match(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})\b/i);
  if (textDateMatch) {
    const monthIndex = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(
      textDateMatch[1].toLowerCase(),
    );
    if (monthIndex >= 0) {
      return `${textDateMatch[3]}-${String(monthIndex + 1).padStart(2, '0')}-${textDateMatch[2].padStart(2, '0')}`;
    }
  }

  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(
      parsed.getDate(),
    ).padStart(2, '0')}`;
  }

  return raw.toLowerCase();
}

function normalizeMpesaTimeKey(value: string | null | undefined) {
  const match = String(value || '').match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/);
  if (!match) {
    return '';
  }

  return `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
}

function normalizeMpesaAmountKey(value: number | null | undefined) {
  if (value === null || value === undefined) {
    return '';
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toFixed(2) : '';
}

function mpesaRetryMergeKey(
  transaction: Pick<
    MpesaTransaction,
    'receiptNumber' | 'transactionDate' | 'completionTime' | 'paidIn' | 'withdrawn' | 'amount' | 'direction'
  >,
) {
  return [
    String(transaction.receiptNumber || '').trim().toUpperCase(),
    normalizeMpesaDateKey(transaction.transactionDate),
    normalizeMpesaTimeKey(transaction.completionTime),
    normalizeMpesaAmountKey(transaction.paidIn),
    normalizeMpesaAmountKey(transaction.withdrawn),
    normalizeMpesaAmountKey(transaction.amount),
    transaction.direction || 'unknown',
  ].join('|');
}

function mergeMpesaRetriedTransactions(
  newTransactions: MpesaTransactionDraft[],
  existingTransactions: MpesaTransaction[],
): MpesaTransactionDraft[] {
  const existingByKey = new Map<string, MpesaTransaction[]>();

  for (const transaction of existingTransactions) {
    const key = mpesaRetryMergeKey(transaction);
    existingByKey.set(key, [...(existingByKey.get(key) || []), transaction]);
  }

  return newTransactions.map((transaction) => {
    const key = mpesaRetryMergeKey(transaction);
    const candidates = existingByKey.get(key) || [];
    const existing = candidates.shift();
    if (!existing) {
      return transaction;
    }

    const existingCategory = String(existing.userCategory || '').trim();
    const existingSupplier = String(existing.userSupplier || '').trim();
    const isIncomingReceipt = transaction.direction === 'in' && transaction.transactionType !== 'mpesa_charge';
    const existingMatchName = String(existing.matchedPoName || '').trim();
    const existingReceivableMatch = /^(invoice|payment)\s+/i.test(existingMatchName);
    const shouldPreserveMatch =
      existing.matchedPoId !== null &&
      existing.matchedPoId !== undefined &&
      (!isIncomingReceipt || existingReceivableMatch);

    return {
      ...transaction,
      matchedPoId: shouldPreserveMatch ? existing.matchedPoId : transaction.matchedPoId,
      matchedPoName: shouldPreserveMatch ? existing.matchedPoName : transaction.matchedPoName,
      matchConfidence: shouldPreserveMatch ? existing.matchConfidence : transaction.matchConfidence,
      userCategory:
        existingCategory && existingCategory !== existing.transactionType ? existingCategory : transaction.userCategory,
      userSupplier:
        existingSupplier && existingSupplier !== String(existing.counterparty || '').trim()
          ? existingSupplier
          : transaction.userSupplier,
      reviewStatus:
        existing.reviewStatus !== 'new' && (!isIncomingReceipt || existing.reviewStatus !== 'verified' || shouldPreserveMatch)
          ? existing.reviewStatus
          : transaction.reviewStatus,
      notes: existing.notes || transaction.notes,
    };
  });
}

export async function createMpesaStatementBatch(input: {
  originalFilename: string;
  storedFilename: string;
  status: MpesaStatementBatch['status'];
  warnings: string[];
  rawTextPreview: string;
  transactions: MpesaTransactionDraft[];
}): Promise<MpesaStatementBatch> {
  const id = uuidv4();
  const safeWarnings = Array.isArray(input.warnings) ? input.warnings : [];
  const safeRawTextPreview = String(input.rawTextPreview || '');
  const safeTransactions = Array.isArray(input.transactions) ? input.transactions : [];
  const matchedCount = safeTransactions.filter((transaction) => Boolean(transaction && transaction.matchedPoId)).length;

  await execute(
    `
      INSERT INTO mpesa_statement_batches (
        id, original_filename, stored_filename, status, transaction_count, matched_count,
        warning_count, warnings_json, raw_text_preview
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      id,
      input.originalFilename,
      input.storedFilename,
      input.status,
      safeTransactions.length,
      matchedCount,
      safeWarnings.length,
      JSON.stringify(safeWarnings),
      safeRawTextPreview,
    ],
  );

  for (const transaction of input.transactions) {
    await execute(
      `
        INSERT INTO mpesa_transactions (
          id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
          paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
          transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
          user_supplier, review_status, notes, ai_notes, candidates_json, raw_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        uuidv4(),
        id,
        transaction.rowIndex,
        transaction.transactionDate,
        transaction.completionTime,
        transaction.receiptNumber,
        transaction.details,
        transaction.paidIn,
        transaction.withdrawn,
        transaction.balance,
        transaction.amount,
        transaction.direction,
        transaction.counterparty,
        transaction.phoneNumber,
        transaction.transactionType,
        transaction.matchedPoId,
        transaction.matchedPoName,
        transaction.matchConfidence,
        transaction.userCategory,
        transaction.userSupplier,
        transaction.reviewStatus,
        transaction.notes,
        transaction.aiNotes || null,
        JSON.stringify(transaction.candidates || []),
        JSON.stringify(transaction.raw || {}),
      ],
    );
  }

  return getMpesaStatementBatchById(id);
}

export async function replaceMpesaStatementBatchExtraction(
  id: string,
  input: {
    originalFilename?: string;
    storedFilename?: string;
    status: MpesaStatementBatch['status'];
    warnings: string[];
    rawTextPreview: string;
    transactions: MpesaTransactionDraft[];
  },
): Promise<MpesaStatementBatch> {
  await getMpesaStatementBatchById(id);
  const existingTransactions = await getMpesaTransactionsByBatchId(id);
  const mergedTransactions = mergeMpesaRetriedTransactions(input.transactions, existingTransactions);
  const matchedCount = mergedTransactions.filter((transaction) => Boolean(transaction.matchedPoId)).length;

  await execute(
    `
      DELETE FROM mpesa_transactions
      WHERE batch_id = ?
    `,
    [id],
  );

  await execute(
    `
      UPDATE mpesa_statement_batches
      SET
        status = ?,
        transaction_count = ?,
        matched_count = ?,
        warning_count = ?,
        warnings_json = ?,
        raw_text_preview = ?,
        original_filename = COALESCE(?, original_filename),
        stored_filename = COALESCE(?, stored_filename),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `,
    [
      input.status,
      mergedTransactions.length,
      matchedCount,
      input.warnings.length,
      JSON.stringify(input.warnings),
      input.rawTextPreview,
      input.originalFilename || null,
      input.storedFilename || null,
      id,
    ],
  );

  for (const transaction of mergedTransactions) {
    await execute(
      `
        INSERT INTO mpesa_transactions (
          id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
          paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
          transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
          user_supplier, review_status, notes, ai_notes, candidates_json, raw_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        uuidv4(),
        id,
        transaction.rowIndex,
        transaction.transactionDate,
        transaction.completionTime,
        transaction.receiptNumber,
        transaction.details,
        transaction.paidIn,
        transaction.withdrawn,
        transaction.balance,
        transaction.amount,
        transaction.direction,
        transaction.counterparty,
        transaction.phoneNumber,
        transaction.transactionType,
        transaction.matchedPoId,
        transaction.matchedPoName,
        transaction.matchConfidence,
        transaction.userCategory,
        transaction.userSupplier,
        transaction.reviewStatus,
        transaction.notes,
        transaction.aiNotes || null,
        JSON.stringify(transaction.candidates || []),
        JSON.stringify(transaction.raw || {}),
      ],
    );
  }

  return getMpesaStatementBatchById(id);
}

export async function getRecentMpesaStatementBatches(limit = 12): Promise<MpesaStatementBatch[]> {
  const rows = await queryAll<Parameters<typeof mapMpesaBatchRow>[0]>(
    `
      SELECT
        b.id,
        b.original_filename,
        b.stored_filename,
        b.status,
        b.transaction_count,
        b.matched_count,
        COALESCE(SUM(CASE WHEN t.review_status = 'new' THEN 1 ELSE 0 END), 0) AS new_count,
        COALESCE(SUM(CASE WHEN t.review_status = 'needs_followup' THEN 1 ELSE 0 END), 0) AS needs_followup_count,
        b.warning_count,
        b.warnings_json,
        b.raw_text_preview,
        b.created_at,
        b.updated_at
      FROM mpesa_statement_batches b
      LEFT JOIN mpesa_transactions t ON t.batch_id = b.id
      GROUP BY
        b.id, b.original_filename, b.stored_filename, b.status, b.transaction_count,
        b.matched_count, b.warning_count, b.warnings_json, b.raw_text_preview,
        b.created_at, b.updated_at
      ORDER BY b.created_at DESC, b.id DESC
      LIMIT ?
    `,
    [limit],
  );

  return rows.map(mapMpesaBatchRow);
}

export async function getMpesaStatementBatchesWithOpenReviewCounts(): Promise<MpesaStatementBatch[]> {
  const rows = await queryAll<Parameters<typeof mapMpesaBatchRow>[0]>(
    `
      SELECT
        b.id,
        b.original_filename,
        b.stored_filename,
        b.status,
        b.transaction_count,
        b.matched_count,
        COALESCE(SUM(CASE WHEN t.review_status = 'new' THEN 1 ELSE 0 END), 0) AS new_count,
        COALESCE(SUM(CASE WHEN t.review_status = 'needs_followup' THEN 1 ELSE 0 END), 0) AS needs_followup_count,
        b.warning_count,
        b.warnings_json,
        b.raw_text_preview,
        b.created_at,
        b.updated_at
      FROM mpesa_statement_batches b
      LEFT JOIN mpesa_transactions t ON t.batch_id = b.id
      GROUP BY
        b.id, b.original_filename, b.stored_filename, b.status, b.transaction_count,
        b.matched_count, b.warning_count, b.warnings_json, b.raw_text_preview,
        b.created_at, b.updated_at
      HAVING new_count > 0 OR needs_followup_count > 0
      ORDER BY b.created_at DESC, b.id DESC
    `,
  );

  return rows.map(mapMpesaBatchRow);
}

export async function hasMpesaStatementUploadedSince(since: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    `SELECT id FROM mpesa_statement_batches WHERE created_at >= ? ORDER BY created_at DESC LIMIT 1`,
    [since],
  );
  return Boolean(row);
}

export async function hasMpesaReviewNotificationSince(since: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    `
      SELECT id
      FROM logs
      WHERE message = 'M-Pesa review notification sent'
        AND created_at >= ?
      ORDER BY created_at DESC
      LIMIT 1
    `,
    [since],
  );

  return Boolean(row);
}

export async function getMpesaStatementBatchById(id: string): Promise<MpesaStatementBatch> {
  const row = await queryOne<Parameters<typeof mapMpesaBatchRow>[0]>(
    `
      SELECT
        b.id,
        b.original_filename,
        b.stored_filename,
        b.status,
        b.transaction_count,
        b.matched_count,
        COALESCE(SUM(CASE WHEN t.review_status = 'new' THEN 1 ELSE 0 END), 0) AS new_count,
        COALESCE(SUM(CASE WHEN t.review_status = 'needs_followup' THEN 1 ELSE 0 END), 0) AS needs_followup_count,
        b.warning_count,
        b.warnings_json,
        b.raw_text_preview,
        b.created_at,
        b.updated_at
      FROM mpesa_statement_batches b
      LEFT JOIN mpesa_transactions t ON t.batch_id = b.id
      WHERE b.id = ?
      GROUP BY
        b.id, b.original_filename, b.stored_filename, b.status, b.transaction_count,
        b.matched_count, b.warning_count, b.warnings_json, b.raw_text_preview,
        b.created_at, b.updated_at
    `,
    [id],
  );

  if (!row) {
    throw new Error(`M-Pesa statement batch ${id} was not found.`);
  }

  return mapMpesaBatchRow(row);
}

export async function markMpesaStatementBatchProcessing(id: string) {
  await execute(
    `UPDATE mpesa_statement_batches SET status = 'processing', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [id],
  );
}

export async function markMpesaStatementBatchExtractionFailed(id: string, message: string) {
  await execute(
    `
      UPDATE mpesa_statement_batches
      SET status = 'failed', warning_count = 1, warnings_json = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `,
    [JSON.stringify([message]), id],
  );
}

export async function createMpesaExtractionJob(input: {
  batchId: string;
  jobType: MpesaExtractionJob['jobType'];
  originalFilename: string;
  storedFilename: string;
  previousStoredFilename?: string | null;
}): Promise<MpesaExtractionJob> {
  const id = uuidv4();
  await execute(
    `
      INSERT INTO mpesa_extraction_jobs (
        id, batch_id, job_type, status, original_filename, stored_filename, previous_stored_filename
      ) VALUES (?, ?, ?, 'pending', ?, ?, ?)
    `,
    [
      id,
      input.batchId,
      input.jobType,
      input.originalFilename,
      input.storedFilename,
      input.previousStoredFilename || null,
    ],
  );

  return getMpesaExtractionJobById(id);
}

export async function getMpesaExtractionJobById(id: string): Promise<MpesaExtractionJob> {
  const row = await queryOne<Parameters<typeof mapMpesaExtractionJobRow>[0]>(
    `
      SELECT id, batch_id, job_type, status, original_filename, stored_filename,
        previous_stored_filename, error_message, transaction_count, created_at,
        updated_at, started_at, completed_at, retry_count, next_retry_at
      FROM mpesa_extraction_jobs
      WHERE id = ?
    `,
    [id],
  );

  if (!row) {
    throw new Error(`M-Pesa extraction job ${id} was not found.`);
  }

  return mapMpesaExtractionJobRow(row);
}

export async function claimNextMpesaExtractionJob(): Promise<MpesaExtractionJob | null> {
  const candidate = await queryOne<{ id: string }>(
    `
      SELECT id
      FROM mpesa_extraction_jobs
      WHERE status = 'pending'
        AND (next_retry_at IS NULL OR next_retry_at <= CURRENT_TIMESTAMP)
      ORDER BY created_at ASC, id ASC
      LIMIT 1
    `,
  );

  if (!candidate) {
    return null;
  }

  const result = await execute(
    `
      UPDATE mpesa_extraction_jobs
      SET status = 'running', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'pending'
    `,
    [candidate.id],
  );

  return result.affectedRows > 0 ? getMpesaExtractionJobById(candidate.id) : null;
}

export async function completeMpesaExtractionJob(input: {
  id: string;
  status: Extract<MpesaExtractionJob['status'], 'completed' | 'failed' | 'dead_letter'>;
  transactionCount?: number | null;
  errorMessage?: string | null;
}) {
  await execute(
    `
      UPDATE mpesa_extraction_jobs
      SET status = ?, transaction_count = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP, next_retry_at = NULL
      WHERE id = ?
    `,
    [input.status, input.transactionCount ?? null, input.errorMessage || null, input.id],
  );
}

export async function createInvoiceExtractionJob(input: {
  originalFilename: string;
  storedFilename: string;
  preferredOcr: string;
}): Promise<InvoiceExtractionJob> {
  const id = uuidv4();
  await execute(
    `
      INSERT INTO invoice_extraction_jobs (
        id, status, original_filename, stored_filename, preferred_ocr, stage, progress
      ) VALUES (?, 'pending', ?, ?, ?, 'queued', 0)
    `,
    [id, input.originalFilename, input.storedFilename, input.preferredOcr],
  );
  return getInvoiceExtractionJobById(id);
}

export async function getInvoiceExtractionJobById(id: string): Promise<InvoiceExtractionJob> {
  const row = await queryOne<Parameters<typeof mapInvoiceExtractionJobRow>[0]>(
    `
      SELECT id, status, original_filename, stored_filename, preferred_ocr, stage, progress,
        result_json, error_message, created_at, updated_at, started_at, completed_at, retry_count, next_retry_at
      FROM invoice_extraction_jobs
      WHERE id = ?
    `,
    [id],
  );
  if (!row) {
    throw new Error(`Invoice extraction job ${id} was not found.`);
  }
  return mapInvoiceExtractionJobRow(row);
}

export async function claimNextInvoiceExtractionJob(): Promise<InvoiceExtractionJob | null> {
  const candidate = await queryOne<{ id: string }>(
    `
      SELECT id FROM invoice_extraction_jobs
      WHERE status = 'pending'
        AND (next_retry_at IS NULL OR next_retry_at <= CURRENT_TIMESTAMP)
      ORDER BY created_at ASC, id ASC
      LIMIT 1
    `,
  );
  if (!candidate) return null;

  const result = await execute(
    `
      UPDATE invoice_extraction_jobs
      SET status = 'running', stage = 'starting', progress = 5,
        started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'pending'
    `,
    [candidate.id],
  );
  return result.affectedRows > 0 ? getInvoiceExtractionJobById(candidate.id) : null;
}

export async function updateInvoiceExtractionJobProgress(input: {
  id: string;
  stage: string;
  progress: number;
}) {
  await execute(
    `
      UPDATE invoice_extraction_jobs
      SET stage = ?, progress = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'running'
    `,
    [input.stage, Math.max(0, Math.min(99, Math.round(input.progress))), input.id],
  );
}

export async function completeInvoiceExtractionJob(input: {
  id: string;
  status: Extract<InvoiceExtractionJob['status'], 'completed' | 'failed' | 'dead_letter'>;
  result?: InvoiceExtractionJob['result'];
  errorMessage?: string | null;
}) {
  await execute(
    `
      UPDATE invoice_extraction_jobs
      SET status = ?, stage = ?, progress = ?, result_json = ?, error_message = ?,
        completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP, next_retry_at = NULL
      WHERE id = ?
    `,
    [
      input.status,
      input.status === 'completed' ? 'completed' : 'failed',
      input.status === 'completed' ? 100 : 0,
      input.result ? JSON.stringify(input.result) : null,
      input.errorMessage || null,
      input.id,
    ],
  );
}

function retryAtSql() {
  return getDatabaseDialect() === 'mysql'
    ? 'DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ? MINUTE)'
    : "datetime(CURRENT_TIMESTAMP, '+' || ? || ' minutes')";
}

export async function scheduleMpesaExtractionJobRetry(input: {
  id: string;
  errorMessage: string;
  maxAttempts?: number;
  delayMinutes?: number;
}) {
  const maxAttempts = Math.max(1, input.maxAttempts || 3);
  const delayMinutes = Math.max(1, input.delayMinutes || 2);
  await execute(
    `UPDATE mpesa_extraction_jobs
     SET status = CASE WHEN retry_count + 1 >= ? THEN 'dead_letter' ELSE 'pending' END,
         retry_count = retry_count + 1,
         next_retry_at = CASE WHEN retry_count + 1 >= ? THEN NULL ELSE ${retryAtSql()} END,
         error_message = ?, started_at = NULL,
         completed_at = CASE WHEN retry_count + 1 >= ? THEN CURRENT_TIMESTAMP ELSE NULL END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [maxAttempts, maxAttempts, delayMinutes, input.errorMessage, maxAttempts, input.id],
  );
}

export async function scheduleInvoiceExtractionJobRetry(input: {
  id: string;
  errorMessage: string;
  maxAttempts?: number;
  delayMinutes?: number;
}) {
  const maxAttempts = Math.max(1, input.maxAttempts || 3);
  const delayMinutes = Math.max(1, input.delayMinutes || 2);
  await execute(
    `UPDATE invoice_extraction_jobs
     SET status = CASE WHEN retry_count + 1 >= ? THEN 'dead_letter' ELSE 'pending' END,
         retry_count = retry_count + 1,
         next_retry_at = CASE WHEN retry_count + 1 >= ? THEN NULL ELSE ${retryAtSql()} END,
         error_message = ?, started_at = NULL,
         completed_at = CASE WHEN retry_count + 1 >= ? THEN CURRENT_TIMESTAMP ELSE NULL END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [maxAttempts, maxAttempts, delayMinutes, input.errorMessage, maxAttempts, input.id],
  );
}

export async function getExtractionQueueHealth() {
  const [mpesa, invoice, poBill] = await Promise.all([
    queryAll<{ status: string; count: number | string }>('SELECT status, COUNT(*) AS count FROM mpesa_extraction_jobs GROUP BY status'),
    queryAll<{ status: string; count: number | string }>('SELECT status, COUNT(*) AS count FROM invoice_extraction_jobs GROUP BY status'),
    queryAll<{ status: string; count: number | string }>('SELECT status, COUNT(*) AS count FROM po_bill_manual_jobs GROUP BY status'),
  ]);
  const map = (rows: Array<{ status: string; count: number | string }>) => Object.fromEntries(rows.map((row) => [row.status, Number(row.count || 0)]));
  return { mpesa: map(mpesa), invoice: map(invoice), poBill: map(poBill) };
}

export async function retryMpesaExtractionJob(id: string) {
  await execute(`UPDATE mpesa_extraction_jobs SET status = 'pending', retry_count = 0, next_retry_at = NULL, error_message = NULL, completed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'dead_letter'`, [id]);
}

export async function retryInvoiceExtractionJob(id: string) {
  await execute(`UPDATE invoice_extraction_jobs SET status = 'pending', retry_count = 0, next_retry_at = NULL, error_message = NULL, completed_at = NULL, stage = 'queued', progress = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'dead_letter'`, [id]);
}

function staleJobCutoff(minutes: number) {
  const cutoff = new Date(Date.now() - minutes * 60 * 1000);
  return cutoff.toISOString().slice(0, 19).replace('T', ' ');
}

export async function reclaimStaleMpesaExtractionJobs(minutes = 30) {
  await execute(
    `UPDATE mpesa_extraction_jobs SET status = 'pending', started_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE status = 'running' AND updated_at < ?`,
    [staleJobCutoff(minutes)],
  );
}

export async function touchMpesaExtractionJob(id: string) {
  await execute(`UPDATE mpesa_extraction_jobs SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'`, [id]);
}

export async function reclaimStaleInvoiceExtractionJobs(minutes = 30) {
  await execute(
    `UPDATE invoice_extraction_jobs SET status = 'pending', started_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE status = 'running' AND updated_at < ?`,
    [staleJobCutoff(minutes)],
  );
}

export async function touchInvoiceExtractionJob(id: string) {
  await execute(`UPDATE invoice_extraction_jobs SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'`, [id]);
}

export async function createPoBillManualJob(input: {
  attachmentId: number;
  purchaseOrderSearch: string;
  mode: PoBillManualJob['mode'];
}): Promise<PoBillManualJob> {
  const id = uuidv4();
  await execute(
    `INSERT INTO po_bill_manual_jobs (id, attachment_id, purchase_order_search, mode) VALUES (?, ?, ?, ?)`,
    [id, input.attachmentId, input.purchaseOrderSearch, input.mode],
  );
  return getPoBillManualJobById(id);
}

export async function getPoBillManualJobById(id: string): Promise<PoBillManualJob> {
  const row = await queryOne<Parameters<typeof mapPoBillManualJobRow>[0]>(
    `SELECT id, attachment_id, purchase_order_search, mode, status, result_json, error_message, created_at, updated_at, started_at, completed_at FROM po_bill_manual_jobs WHERE id = ?`,
    [id],
  );
  if (!row) throw new Error(`PO Bill job ${id} was not found.`);
  return mapPoBillManualJobRow(row);
}

export async function claimNextPoBillManualJob(): Promise<PoBillManualJob | null> {
  const candidate = await queryOne<{ id: string }>(`SELECT id FROM po_bill_manual_jobs WHERE status = 'pending' ORDER BY created_at ASC, id ASC LIMIT 1`);
  if (!candidate) return null;
  const result = await execute(
    `UPDATE po_bill_manual_jobs SET status = 'running', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'`,
    [candidate.id],
  );
  return result.affectedRows > 0 ? getPoBillManualJobById(candidate.id) : null;
}

export async function completePoBillManualJob(input: {
  id: string;
  status: Extract<PoBillManualJob['status'], 'completed' | 'failed'>;
  result?: PoBillManualJob['result'];
  errorMessage?: string | null;
}) {
  await execute(
    `UPDATE po_bill_manual_jobs SET status = ?, result_json = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [input.status, input.result ? JSON.stringify(input.result) : null, input.errorMessage || null, input.id],
  );
}

export async function cleanupOrphanedPoBillManualJobs() {
  await execute(
    `UPDATE po_bill_manual_jobs SET status = 'failed', error_message = 'Job was interrupted by a server restart or timeout.', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE status = 'running'`,
  );
}

export async function reclaimStalePoBillManualJobs(minutes = 5) {
  await execute(
    `UPDATE po_bill_manual_jobs SET status = 'failed', error_message = 'Job timed out after exceeding maximum duration.', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE status = 'running' AND updated_at < ?`,
    [staleJobCutoff(minutes)],
  );
}

export async function touchPoBillManualJob(id: string) {
  await execute(`UPDATE po_bill_manual_jobs SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'`, [id]);
}

export async function enqueueShopFloorValidationJob(input: {
  jobType: ShopFloorValidationJob['jobType'];
  pickingId: number;
  actorEmail: string;
  actorName: string;
}): Promise<ShopFloorValidationJob> {
  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM shop_floor_validation_jobs WHERE picking_id = ? AND job_type = ? AND status IN ('pending', 'running') LIMIT 1`,
    [input.pickingId, input.jobType],
  );
  if (existing) {
    return getShopFloorValidationJobById(existing.id);
  }

  const id = randomUUID();
  const now = new Date().toISOString();
  await execute(
    `INSERT INTO shop_floor_validation_jobs (id, job_type, picking_id, actor_email, actor_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
    [id, input.jobType, input.pickingId, input.actorEmail, input.actorName, now, now],
  );
  return getShopFloorValidationJobById(id);
}

export async function getShopFloorValidationJobById(id: string): Promise<ShopFloorValidationJob> {
  const row = await queryOne<Parameters<typeof mapShopFloorValidationJobRow>[0]>(
    `SELECT id, job_type, picking_id, actor_email, actor_name, status, error_message, created_at, updated_at, started_at, completed_at FROM shop_floor_validation_jobs WHERE id = ?`,
    [id],
  );
  if (!row) throw new Error(`Shop floor validation job ${id} was not found.`);
  return mapShopFloorValidationJobRow(row);
}

export async function claimNextShopFloorValidationJob(): Promise<ShopFloorValidationJob | null> {
  const candidate = await queryOne<{ id: string }>(
    `SELECT id FROM shop_floor_validation_jobs WHERE status = 'pending' ORDER BY created_at ASC, id ASC LIMIT 1`,
  );
  if (!candidate) return null;
  const result = await execute(
    `UPDATE shop_floor_validation_jobs SET status = 'running', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'`,
    [candidate.id],
  );
  return result.affectedRows > 0 ? getShopFloorValidationJobById(candidate.id) : null;
}

export async function completeShopFloorValidationJob(input: {
  id: string;
  status: Extract<ShopFloorValidationJob['status'], 'completed' | 'failed'>;
  errorMessage?: string | null;
}) {
  await execute(
    `UPDATE shop_floor_validation_jobs SET status = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [input.status, input.errorMessage || null, input.id],
  );
}

export async function touchShopFloorValidationJob(id: string) {
  await execute(`UPDATE shop_floor_validation_jobs SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'`, [id]);
}

export async function reclaimStaleShopFloorValidationJobs(minutes = 15) {
  await execute(
    `UPDATE shop_floor_validation_jobs SET status = 'pending', started_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE status = 'running' AND updated_at < ?`,
    [staleJobCutoff(minutes)],
  );
}

export async function getActiveShopFloorValidationJobs(jobType = 'receipt'): Promise<ShopFloorValidationJob[]> {
  const rows = await queryAll<Parameters<typeof mapShopFloorValidationJobRow>[0]>(
    `SELECT id, job_type, picking_id, actor_email, actor_name, status, error_message, created_at, updated_at, started_at, completed_at FROM shop_floor_validation_jobs WHERE job_type = ? AND status IN ('pending', 'running') ORDER BY created_at ASC`,
    [jobType],
  );
  return rows.map(mapShopFloorValidationJobRow);
}

export async function getRecentShopFloorValidationJobs(jobType = 'receipt', limit = 20): Promise<ShopFloorValidationJob[]> {
  const rows = await queryAll<Parameters<typeof mapShopFloorValidationJobRow>[0]>(
    `SELECT id, job_type, picking_id, actor_email, actor_name, status, error_message, created_at, updated_at, started_at, completed_at FROM shop_floor_validation_jobs WHERE job_type = ? ORDER BY created_at DESC LIMIT ?`,
    [jobType, limit],
  );
  return rows.map(mapShopFloorValidationJobRow);
}

export async function deleteMpesaStatementBatch(id: string): Promise<MpesaStatementBatch> {
  const batch = await getMpesaStatementBatchById(id);

  await execute(
    `
      DELETE FROM mpesa_transactions
      WHERE batch_id = ?
    `,
    [id],
  );

  await execute(
    `
      DELETE FROM mpesa_statement_batches
      WHERE id = ?
    `,
    [id],
  );

  return batch;
}

export async function getMpesaTransactionsByBatchId(batchId: string): Promise<MpesaTransaction[]> {
  const rows = await queryAll<Parameters<typeof mapMpesaTransactionRow>[0]>(
    `
      SELECT
        id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
        paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
        transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
        user_supplier, review_status, notes, ai_notes, candidates_json, raw_json, created_at, updated_at
      FROM mpesa_transactions
      WHERE batch_id = ?
      ORDER BY row_index ASC, id ASC
    `,
    [batchId],
  );

  return rows.map(mapMpesaTransactionRow);
}

export async function getMpesaTransactionsByIds(ids: string[]): Promise<MpesaTransaction[]> {
  const uniqueIds = [...new Set(ids.map((id) => String(id || '').trim()).filter(Boolean))];
  if (uniqueIds.length === 0) {
    return [];
  }

  const placeholders = uniqueIds.map(() => '?').join(', ');
  const rows = await queryAll<Parameters<typeof mapMpesaTransactionRow>[0]>(
    `
      SELECT
        id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
        paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
        transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
        user_supplier, review_status, notes, ai_notes, candidates_json, raw_json,
        created_at, updated_at
      FROM mpesa_transactions
      WHERE id IN (${placeholders})
    `,
    uniqueIds,
  );

  return rows.map(mapMpesaTransactionRow);
}

export async function getMpesaTransactionExplorerOptions(): Promise<MpesaTransactionExplorerOptions> {
  const [categoryRows, monthRows, statementRows] = await Promise.all([
    queryAll<{ category: string | null }>(
      `
        SELECT DISTINCT COALESCE(NULLIF(user_category, ''), transaction_type, 'unknown') AS category
        FROM mpesa_transactions
        ORDER BY category ASC
      `,
    ),
    queryAll<{ month: string | null }>(
      `
        SELECT DISTINCT SUBSTR(transaction_date, 1, 7) AS month
        FROM mpesa_transactions
        WHERE transaction_date IS NOT NULL AND transaction_date <> ''
        ORDER BY month DESC
      `,
    ),
    queryAll<{
      id: string;
      original_filename: string;
      created_at: string;
      transaction_count: number | string | null;
    }>(
      `
        SELECT id, original_filename, created_at, transaction_count
        FROM mpesa_statement_batches
        ORDER BY created_at DESC, id DESC
      `,
    ),
  ]);

  return {
    categories: categoryRows
      .map((row) => String(row.category || '').trim())
      .filter((category, index, list) => Boolean(category) && list.indexOf(category) === index),
    months: monthRows
      .map((row) => String(row.month || '').trim())
      .filter((month, index, list) => /^\d{4}-\d{2}$/.test(month) && list.indexOf(month) === index),
    statements: statementRows.map((row) => ({
      id: row.id,
      originalFilename: row.original_filename,
      createdAt: row.created_at,
      transactionCount: Number(row.transaction_count || 0),
    })),
  };
}

export async function getMpesaTransactionExplorerRows(
  filters: MpesaTransactionExplorerFilters,
): Promise<MpesaTransactionExplorerRow[]> {
  const dialect = getDatabaseDialect();
  const searchTextExpression =
    dialect === 'mysql'
      ? `LOWER(CONCAT_WS(' ', t.counterparty, t.user_supplier, t.details, t.phone_number, t.receipt_number, t.matched_po_name, t.notes, t.ai_notes, CAST(COALESCE(t.amount, 0) AS CHAR), CAST(COALESCE(t.balance, 0) AS CHAR), t.raw_json, b.original_filename))`
      : `LOWER(COALESCE(t.counterparty, '') || ' ' || COALESCE(t.user_supplier, '') || ' ' || COALESCE(t.details, '') || ' ' || COALESCE(t.phone_number, '') || ' ' || COALESCE(t.receipt_number, '') || ' ' || COALESCE(t.matched_po_name, '') || ' ' || COALESCE(t.notes, '') || ' ' || COALESCE(t.ai_notes, '') || ' ' || CAST(COALESCE(t.amount, 0) AS TEXT) || ' ' || CAST(COALESCE(t.balance, 0) AS TEXT) || ' ' || COALESCE(t.raw_json, '') || ' ' || COALESCE(b.original_filename, ''))`;
  const where: string[] = [];
  const params: Array<string | number> = [];
  const nameTokens = filters.name
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);

  for (const token of nameTokens) {
    where.push(`${searchTextExpression} LIKE ?`);
    params.push(`%${token}%`);
  }

  if (filters.partyRole === 'sender') {
    where.push(`(t.direction = 'in' OR COALESCE(t.paid_in, 0) > 0)`);
  } else if (filters.partyRole === 'receiver') {
    where.push(`(t.direction = 'out' OR COALESCE(t.withdrawn, 0) > 0)`);
  }

  if (filters.category) {
    where.push(`COALESCE(NULLIF(t.user_category, ''), t.transaction_type, 'unknown') = ?`);
    params.push(filters.category);
  }

  if (filters.month) {
    where.push(`SUBSTR(t.transaction_date, 1, 7) = ?`);
    params.push(filters.month);
  }

  if (filters.reviewStatus) {
    where.push(`t.review_status = ?`);
    params.push(filters.reviewStatus);
  }

  if (filters.statementId) {
    where.push(`t.batch_id = ?`);
    params.push(filters.statementId);
  }

  const rows = await queryAll<Parameters<typeof mapMpesaTransactionExplorerRow>[0]>(
    `
      SELECT
        t.id,
        t.batch_id,
        t.row_index,
        t.transaction_date,
        t.completion_time,
        t.receipt_number,
        t.details,
        t.paid_in,
        t.withdrawn,
        t.balance,
        t.amount,
        t.direction,
        t.counterparty,
        t.phone_number,
        t.transaction_type,
        t.matched_po_id,
        t.matched_po_name,
        t.match_confidence,
        t.user_category,
        t.user_supplier,
        t.review_status,
        t.notes,
        t.ai_notes,
        t.candidates_json,
        t.raw_json,
        t.created_at,
        t.updated_at,
        COALESCE(NULLIF(t.user_category, ''), t.transaction_type, 'unknown') AS effective_category,
        b.original_filename AS batch_original_filename,
        b.stored_filename AS batch_stored_filename,
        b.created_at AS batch_created_at
      FROM mpesa_transactions t
      INNER JOIN mpesa_statement_batches b ON b.id = t.batch_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY
        SUBSTR(t.transaction_date, 1, 10) DESC,
        t.completion_time DESC,
        b.created_at DESC,
        t.row_index ASC,
        t.id ASC
    `,
    params,
  );

  return rows.map(mapMpesaTransactionExplorerRow);
}

export async function getReviewedSalaryAdvanceTransactionsByPeriod(input: {
  periodStart: string;
  periodEnd: string;
}): Promise<MpesaTransaction[]> {
  const rows = await queryAll<Parameters<typeof mapMpesaTransactionRow>[0]>(
    `
      SELECT
        id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
        paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
        transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
        user_supplier, review_status, notes, ai_notes, candidates_json, raw_json, created_at, updated_at
      FROM mpesa_transactions
      WHERE COALESCE(NULLIF(user_category, ''), transaction_type) = 'advance_salary'
        AND review_status IN ('reviewed', 'verified')
        AND SUBSTR(transaction_date, 1, 10) >= ?
        AND SUBSTR(transaction_date, 1, 10) <= ?
      ORDER BY SUBSTR(transaction_date, 1, 10) ASC, completion_time ASC, row_index ASC, id ASC
    `,
    [input.periodStart, input.periodEnd],
  );

  return rows.map(mapMpesaTransactionRow);
}

/** Get all matched transactions across all batches from a given month onwards, skipping already-verified ones */
export async function getMatchedOutgoingTransactionsSince(
  fromMonth: string,
): Promise<MpesaTransaction[]> {
  const rows = await queryAll<Parameters<typeof mapMpesaTransactionRow>[0]>(
    `
      SELECT
        id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
        paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
        transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
        user_supplier, review_status, notes, ai_notes, candidates_json, raw_json, created_at, updated_at
      FROM mpesa_transactions
      WHERE matched_po_id IS NOT NULL
        AND direction = 'out'
        AND transaction_type NOT IN ('mpesa_charge', 'staff_lunch_expense', 'staff_transport_expense', 'office_water_expense', 'cash_withdrawal', 'internal_transfer', 'bank_transfer')
        AND SUBSTR(transaction_date, 1, 7) >= ?
        AND (review_status IS NULL OR review_status <> 'verified')
      ORDER BY SUBSTR(transaction_date, 1, 10) ASC, completion_time ASC, row_index ASC, id ASC
    `,
    [fromMonth],
  );

  return rows.map(mapMpesaTransactionRow);
}

/** Get all matched incoming customer receipt transactions across all batches from a given month, skipping already-verified ones */
export async function getMatchedIncomingTransactionsSince(
  fromMonth: string,
): Promise<MpesaTransaction[]> {
  const rows = await queryAll<Parameters<typeof mapMpesaTransactionRow>[0]>(
    `
      SELECT
        id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
        paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
        transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
        user_supplier, review_status, notes, ai_notes, candidates_json, raw_json, created_at, updated_at
      FROM mpesa_transactions
      WHERE matched_po_id IS NOT NULL
        AND (direction = 'in' OR COALESCE(paid_in, 0) > 0)
        AND transaction_type NOT IN ('mpesa_charge')
        AND SUBSTR(transaction_date, 1, 7) >= ?
        AND (review_status IS NULL OR review_status <> 'verified')
      ORDER BY SUBSTR(transaction_date, 1, 10) ASC, completion_time ASC, row_index ASC, id ASC
    `,
    [fromMonth],
  );

  return rows.map(mapMpesaTransactionRow);
}

async function refreshMpesaStatementBatchReviewState(batchId: string) {
  const summary = await queryOne<{
    transaction_count: number | string | null;
    matched_count: number | string | null;
    reviewed_count: number | string | null;
  }>(
    `
      SELECT
        COUNT(*) AS transaction_count,
        COALESCE(SUM(CASE WHEN matched_po_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS matched_count,
        COALESCE(SUM(CASE WHEN review_status <> 'new' THEN 1 ELSE 0 END), 0) AS reviewed_count
      FROM mpesa_transactions
      WHERE batch_id = ?
    `,
    [batchId],
  );
  const transactionCount = Number(summary?.transaction_count || 0);
  const matchedCount = Number(summary?.matched_count || 0);
  const reviewedCount = Number(summary?.reviewed_count || 0);
  const status: MpesaStatementBatch['status'] =
    transactionCount > 0 && reviewedCount >= transactionCount ? 'parsed' : 'needs_review';

  await execute(
    `
      UPDATE mpesa_statement_batches
      SET
        status = ?,
        transaction_count = ?,
        matched_count = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `,
    [status, transactionCount, matchedCount, batchId],
  );
}

export async function autoVerifyMpesaTransactionsByRule(batchId?: string): Promise<number> {
  const autoVerifyCondition = `
    (
      direction = 'in'
      OR COALESCE(paid_in, 0) > 0
      OR transaction_type = 'customer_receipt'
      OR transaction_type = 'mpesa_charge'
      OR user_category = 'mpesa_charge'
      OR matched_po_name LIKE 'Invoice %'
    )
  `;
  const params = batchId ? [batchId] : [];
  const batchFilter = batchId ? 'AND batch_id = ?' : '';
  const affectedBatchRows = await queryAll<{ batch_id: string }>(
    `
      SELECT DISTINCT batch_id
      FROM mpesa_transactions
      WHERE ${autoVerifyCondition}
        AND (review_status IS NULL OR review_status <> 'verified')
        ${batchFilter}
    `,
    params,
  );

  if (!affectedBatchRows.length) {
    return 0;
  }

  const result = await execute(
    `
      UPDATE mpesa_transactions
      SET
        review_status = 'verified',
        updated_at = CURRENT_TIMESTAMP
      WHERE ${autoVerifyCondition}
        AND (review_status IS NULL OR review_status <> 'verified')
        ${batchFilter}
    `,
    params,
  );

  for (const row of affectedBatchRows) {
    await refreshMpesaStatementBatchReviewState(row.batch_id);
  }

  return result.affectedRows;
}

export async function updateMpesaTransactions(
  batchId: string,
  patches: Array<{
    id: string;
    matchedPoId?: number | null;
    matchedPoName?: string | null;
    matchConfidence?: number | null;
    candidates?: MpesaPurchaseOrderCandidate[];
    userCategory?: string | null;
    userSupplier?: string | null;
    reviewStatus?: MpesaTransaction['reviewStatus'];
    notes?: string | null;
    aiNotes?: string | null;
  }>,
) {
  for (const patch of patches) {
    const shouldUpdateMatchConfidence = Object.prototype.hasOwnProperty.call(patch, 'matchConfidence');
    const shouldUpdateCandidates = Object.prototype.hasOwnProperty.call(patch, 'candidates');
    const shouldUpdateNotes = Object.prototype.hasOwnProperty.call(patch, 'notes') && patch.notes !== undefined;
    const shouldUpdateAiNotes = Object.prototype.hasOwnProperty.call(patch, 'aiNotes') && patch.aiNotes !== undefined;
    await execute(
      `
        UPDATE mpesa_transactions
        SET
          matched_po_id = ?,
          matched_po_name = ?,
          match_confidence = CASE WHEN ? = 1 THEN ? ELSE match_confidence END,
          candidates_json = CASE WHEN ? = 1 THEN ? ELSE candidates_json END,
          user_category = ?,
          user_supplier = ?,
          review_status = ?,
          notes = CASE WHEN ? = 1 THEN ? ELSE notes END,
          ai_notes = CASE WHEN ? = 1 THEN ? ELSE ai_notes END,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND batch_id = ?
      `,
      [
        patch.matchedPoId ?? null,
        patch.matchedPoName ?? null,
        shouldUpdateMatchConfidence ? 1 : 0,
        patch.matchConfidence ?? null,
        shouldUpdateCandidates ? 1 : 0,
        shouldUpdateCandidates ? JSON.stringify(patch.candidates || []) : null,
        patch.userCategory || null,
        patch.userSupplier || null,
        patch.reviewStatus || 'new',
        shouldUpdateNotes ? 1 : 0,
        patch.notes || null,
        shouldUpdateAiNotes ? 1 : 0,
        patch.aiNotes || null,
        patch.id,
        batchId,
      ],
    );
  }

  await refreshMpesaStatementBatchReviewState(batchId);

  return getMpesaStatementBatchById(batchId);
}

export async function updateMpesaTransactionAdminReviewFields(
  patches: Array<{
    id: string;
    batchId: string;
    userCategory?: string | null;
    reviewStatus?: MpesaTransaction['reviewStatus'];
    notes?: string | null;
    aiNotes?: string | null;
    matchedPoId?: number | null;
    matchedPoName?: string | null;
  }>,
) {
  const batchIds = new Set<string>();

  for (const patch of patches) {
    if (!patch.id || !patch.batchId) {
      continue;
    }

    const shouldUpdateNotes = Object.prototype.hasOwnProperty.call(patch, 'notes') && patch.notes !== undefined;
    const shouldUpdateAiNotes = Object.prototype.hasOwnProperty.call(patch, 'aiNotes') && patch.aiNotes !== undefined;
    const shouldUpdateMatchedPo = Object.prototype.hasOwnProperty.call(patch, 'matchedPoId');

    await execute(
      `
        UPDATE mpesa_transactions
        SET
          user_category = ?,
          review_status = ?,
          notes = CASE WHEN ? = 1 THEN ? ELSE notes END,
          ai_notes = CASE WHEN ? = 1 THEN ? ELSE ai_notes END,
          matched_po_id = CASE WHEN ? = 1 THEN ? ELSE matched_po_id END,
          matched_po_name = CASE WHEN ? = 1 THEN ? ELSE matched_po_name END,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND batch_id = ?
      `,
      [
        patch.userCategory || null,
        patch.reviewStatus || 'new',
        shouldUpdateNotes ? 1 : 0,
        patch.notes || null,
        shouldUpdateAiNotes ? 1 : 0,
        patch.aiNotes || null,
        shouldUpdateMatchedPo ? 1 : 0,
        patch.matchedPoId ?? null,
        shouldUpdateMatchedPo ? 1 : 0,
        patch.matchedPoName ?? null,
        patch.id,
        patch.batchId,
      ],
    );
    batchIds.add(patch.batchId);
  }

  for (const batchId of batchIds) {
    await refreshMpesaStatementBatchReviewState(batchId);
  }

  return batchIds.size;
}

export async function insertLog(entry: {
  historyId?: string | null;
  level: LogEntry['level'];
  message: string;
  context?: Record<string, unknown>;
}) {
  const id = uuidv4();
  await execute(
    `
      INSERT INTO logs (id, history_id, level, message, context_json)
      VALUES (?, ?, ?, ?, ?)
    `,
    [id, entry.historyId || null, entry.level, entry.message, JSON.stringify(entry.context || {})],
  );
  return id;
}

export async function getRecentLogs(limit = 50, historyId?: string): Promise<LogEntry[]> {
  const rows = historyId
    ? await queryAll<{
        id: string;
        history_id: string | null;
        level: LogEntry['level'];
        message: string;
        context_json: string;
        created_at: string;
      }>(
        `
          SELECT id, history_id, level, message, context_json, created_at
          FROM logs
          WHERE history_id = ?
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `,
        [historyId, limit],
      )
    : await queryAll<{
        id: string;
        history_id: string | null;
        level: LogEntry['level'];
        message: string;
        context_json: string;
        created_at: string;
      }>(
        `
          SELECT id, history_id, level, message, context_json, created_at
          FROM logs
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `,
        [limit],
      );

  return rows.map((row) => ({
    id: row.id,
    historyId: row.history_id,
    level: row.level,
    message: row.message,
    context: safeJsonParse(row.context_json, {}),
    createdAt: row.created_at,
  }));
}

export async function getSentReportLogs(limit = 30): Promise<SentReportLogEntry[]> {
  const maxLimit = Math.max(1, Math.min(limit, 100));
  const rows = await queryAll<{
    id: string;
    level: 'info' | 'warn' | 'error';
    message: string;
    context_json: string;
    created_at: string;
  }>(
    `
      SELECT id, level, message, context_json, created_at
      FROM logs
      WHERE message IN (
        'Wednesday Shop Floor report sent',
        'Hourly shop-floor task reminders completed',
        'M-Pesa review notification sent',
        'Large MO overtime suggestion sent',
        'Sent campaign summary report email to dbadmin',
        'Unreadable PO bill document notification sent',
        'Email automation completed',
        'Email automation failed',
        'Failed sending campaign report email to dbadmin'
      )
      OR message LIKE '%Shop Floor report sent%'
      OR message LIKE '%report sent%'
      OR message LIKE '%notification sent%'
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `,
    [maxLimit * 2],
  );

  const results: SentReportLogEntry[] = [];
  for (const row of rows) {
    const ctx = safeJsonParse<Record<string, any>>(row.context_json, {});
    const msg = row.message;

    if (msg.includes('Wednesday Shop Floor report sent') || msg.includes('Shop Floor report sent')) {
      const recipients = Array.isArray(ctx.recipients) ? ctx.recipients : (ctx.recipient ? [ctx.recipient] : []);
      const smtpAcc = ctx.smtpAccount ? ` via ${ctx.smtpAccount}` : '';
      results.push({
        id: row.id,
        reportName: 'Wednesday Shop Floor Accountability Report',
        reportType: 'weekly_pdf',
        status: 'sent',
        level: row.level,
        timestamp: row.created_at,
        recipients,
        summary: ctx.response ? `Sent${smtpAcc} (${ctx.response})` : `Delivered to ${recipients.length} recipient(s)${smtpAcc}`,
        details: ctx,
        downloadUrl: '/shop-floor/operators/weekly-report.pdf',
        rawMessage: msg,
      });
      continue;
    }

    if (msg === 'Hourly shop-floor task reminders completed') {
      const sentCount = Number(ctx.sent || 0);
      const usersWithTasks = Number(ctx.usersWithTasks || 0);
      const excl = Array.isArray(ctx.excluded) && ctx.excluded.length > 0 ? ` (excl: ${ctx.excluded.join(', ')})` : '';
      results.push({
        id: row.id,
        reportName: 'Shop Floor Task Reminders',
        reportType: 'task_reminders',
        status: 'completed',
        level: row.level,
        timestamp: row.created_at,
        recipients: [`${sentCount} operator(s)${excl}`],
        summary: `Dispatched task notifications to ${sentCount} operator(s) with active work (${usersWithTasks} operators with tasks)`,
        details: ctx,
        rawMessage: msg,
      });
      continue;
    }

    if (msg === 'M-Pesa review notification sent') {
      const recipient = String(ctx.recipient || '');
      const statementCount = Number(ctx.statementCount || 0);
      results.push({
        id: row.id,
        reportName: 'Daily M-Pesa Review Notification',
        reportType: 'mpesa_review',
        status: 'sent',
        level: row.level,
        timestamp: row.created_at,
        recipients: recipient ? [recipient] : [],
        summary: `Dispatched review alert for ${statementCount} statement(s)`,
        details: ctx,
        rawMessage: msg,
      });
      continue;
    }

    if (msg === 'Daily MO stock shortage report sent') {
      const recipients = Array.isArray(ctx.recipients) ? ctx.recipients.map(String) : [];
      const totalShort = Number(ctx.totalMosLackingStock || 0);
      const mismatches = Number(ctx.criticalBoardMismatchesCount || 0);
      results.push({
        id: row.id,
        reportName: 'Daily MO Stock Shortage & Board Audit',
        reportType: 'mo_stock_shortage',
        status: 'sent',
        level: row.level,
        timestamp: row.created_at,
        recipients,
        summary: `Dispatched stock report: ${totalShort} MO(s) lacking stock (${mismatches} board mismatch${mismatches === 1 ? '' : 'es'})`,
        details: ctx,
        downloadUrl: '/reports/mo-stock-shortage',
        rawMessage: msg,
      });
      continue;
    }

    if (msg === 'Large MO overtime suggestion sent') {
      const recipient = String(ctx.recipient || '');
      const moIds = Array.isArray(ctx.moIds) ? ctx.moIds : [];
      results.push({
        id: row.id,
        reportName: 'Large MO Overtime Suggestion',
        reportType: 'overtime_suggestion',
        status: 'sent',
        level: row.level,
        timestamp: row.created_at,
        recipients: recipient ? [recipient] : [],
        summary: `Sent overtime suggestion for ${moIds.length} large cutting MO(s)`,
        details: ctx,
        rawMessage: msg,
      });
      continue;
    }

    if (msg === 'Sent campaign summary report email to dbadmin') {
      const recipient = String(ctx.recipient || '');
      const scanned = ctx.metrics?.totalScanned ?? 0;
      const passed = ctx.metrics?.totalPassed ?? 0;
      results.push({
        id: row.id,
        reportName: 'PO Bill Campaign Summary Report',
        reportType: 'campaign_summary',
        status: 'sent',
        level: row.level,
        timestamp: row.created_at,
        recipients: recipient ? [recipient] : [],
        summary: `Emailed campaign summary (Scanned: ${scanned}, Passed: ${passed})`,
        details: ctx,
        rawMessage: msg,
      });
      continue;
    }

    if (msg === 'Unreadable PO bill document notification sent') {
      const recipient = String(ctx.recipient || '');
      results.push({
        id: row.id,
        reportName: 'Unreadable PO Bill Document Notification',
        reportType: 'unreadable_doc',
        status: 'warning',
        level: row.level,
        timestamp: row.created_at,
        recipients: recipient ? [recipient] : [],
        summary: `Alert sent for attachment #${ctx.attachmentId || ''} (${ctx.attachmentName || 'document'})`,
        details: ctx,
        rawMessage: msg,
      });
      continue;
    }

    if (msg === 'Email automation failed') {
      const name = String(ctx.name || ctx.id || 'Email Automation');
      results.push({
        id: row.id,
        reportName: name,
        reportType: 'general',
        status: 'failed',
        level: 'error',
        timestamp: row.created_at,
        recipients: [],
        summary: String(ctx.error || 'Automation failed to execute'),
        details: ctx,
        rawMessage: msg,
      });
      continue;
    }

    if (msg === 'Email automation completed') {
      const id = String(ctx.id || '');
      if (id === 'shop-floor-reminders') {
        continue;
      }
      const name = String(ctx.name || id || 'Automated Email');
      let reportType: SentReportLogEntry['reportType'] = 'custom_email';
      if (id === 'weekly-shop-floor-report') reportType = 'weekly_pdf';
      else if (id === 'mpesa-review') reportType = 'mpesa_review';
      else if (id === 'mo-overtime') reportType = 'overtime_suggestion';
      else if (id === 'mo-stock-shortage-report') reportType = 'mo_stock_shortage';

      results.push({
        id: row.id,
        reportName: name,
        reportType,
        status: 'completed',
        level: row.level,
        timestamp: row.created_at,
        recipients: [],
        summary: `Automation "${name}" (${ctx.frequency || 'scheduled'}) completed cycle`,
        details: ctx,
        rawMessage: msg,
      });
      continue;
    }

    if (msg.toLowerCase().includes('report') || msg.toLowerCase().includes('notification')) {
      results.push({
        id: row.id,
        reportName: msg,
        reportType: 'general',
        status: row.level === 'error' ? 'failed' : row.level === 'warn' ? 'warning' : 'sent',
        level: row.level,
        timestamp: row.created_at,
        recipients: Array.isArray(ctx.recipients) ? ctx.recipients : (ctx.recipient ? [ctx.recipient] : []),
        summary: msg,
        details: ctx,
        rawMessage: msg,
      });
    }
  }

  return results.slice(0, maxLimit);
}

function mapHistoryRow(row: {
  id: string;
  order_id: number;
  order_name: string;
  attachment_id: number;
  attachment_name: string;
  status: string;
  summary: string | null;
  error_message: string | null;
  extracted_result_id: string | null;
  computed_signature: string | null;
  stored_signature: string | null;
  signature_comparison: SignatureComparisonResult | null;
  send_skipped: number | boolean;
  signature_written: number | boolean;
  created_at: string;
  updated_at: string;
}): HistoryEntry {
  return {
    id: row.id,
    orderId: Number(row.order_id),
    orderName: row.order_name,
    attachmentId: Number(row.attachment_id),
    attachmentName: row.attachment_name,
    status: row.status,
    summary: row.summary,
    errorMessage: row.error_message,
    extractedResultId: row.extracted_result_id,
    computedSignature: row.computed_signature,
    storedSignature: row.stored_signature,
    signatureComparison: row.signature_comparison,
    sendSkipped: Boolean(row.send_skipped),
    signatureWritten: Boolean(row.signature_written),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function insertHistory(entry: {
  orderId: number;
  orderName: string;
  attachmentId: number;
  attachmentName: string;
  status: string;
  summary?: string | null;
  errorMessage?: string | null;
  computedSignature?: string | null;
  storedSignature?: string | null;
  signatureComparison?: SignatureComparisonResult | null;
  sendSkipped?: boolean;
  signatureWritten?: boolean;
}) {
  const id = uuidv4();
  await execute(
    `
      INSERT INTO history (
        id, order_id, order_name, attachment_id, attachment_name, status, summary, error_message,
        computed_signature, stored_signature, signature_comparison, send_skipped, signature_written
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      id,
      entry.orderId,
      entry.orderName,
      entry.attachmentId,
      entry.attachmentName,
      entry.status,
      entry.summary || null,
      entry.errorMessage || null,
      entry.computedSignature || null,
      entry.storedSignature || null,
      entry.signatureComparison || null,
      entry.sendSkipped ? 1 : 0,
      entry.signatureWritten ? 1 : 0,
    ],
  );
  return getHistoryById(id);
}

export async function updateHistory(
  id: string,
  patch: Partial<HistoryEntry> & {
    extractedResultId?: string | null;
    errorMessage?: string | null;
    computedSignature?: string | null;
    storedSignature?: string | null;
    signatureComparison?: SignatureComparisonResult | null;
    sendSkipped?: boolean;
    signatureWritten?: boolean;
  },
) {
  const current = await getHistoryById(id);
  await execute(
    `
      UPDATE history
      SET
        status = ?,
        summary = ?,
        error_message = ?,
        extracted_result_id = ?,
        computed_signature = ?,
        stored_signature = ?,
        signature_comparison = ?,
        send_skipped = ?,
        signature_written = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `,
    [
      patch.status ?? current.status,
      patch.summary ?? current.summary,
      patch.errorMessage ?? current.errorMessage,
      patch.extractedResultId ?? current.extractedResultId,
      patch.computedSignature ?? current.computedSignature,
      patch.storedSignature ?? current.storedSignature,
      patch.signatureComparison ?? current.signatureComparison,
      (patch.sendSkipped ?? current.sendSkipped) ? 1 : 0,
      (patch.signatureWritten ?? current.signatureWritten) ? 1 : 0,
      id,
    ],
  );
  return getHistoryById(id);
}

export async function getHistoryById(id: string): Promise<HistoryEntry> {
  const row = await queryOne<{
    id: string;
    order_id: number;
    order_name: string;
    attachment_id: number;
    attachment_name: string;
    status: string;
    summary: string | null;
    error_message: string | null;
    extracted_result_id: string | null;
    computed_signature: string | null;
    stored_signature: string | null;
    signature_comparison: SignatureComparisonResult | null;
    send_skipped: number | boolean;
    signature_written: number | boolean;
    created_at: string;
    updated_at: string;
  }>(
    `
      SELECT
        id, order_id, order_name, attachment_id, attachment_name, status, summary, error_message,
        extracted_result_id, computed_signature, stored_signature, signature_comparison,
        send_skipped, signature_written, created_at, updated_at
      FROM history
      WHERE id = ?
    `,
    [id],
  );

  if (!row) {
    throw new Error(`History entry ${id} was not found.`);
  }

  return mapHistoryRow(row);
}

export async function getRecentHistory(limit = 20, orderId?: number): Promise<HistoryEntry[]> {
  const rows = orderId
    ? await queryAll<{
        id: string;
        order_id: number;
        order_name: string;
        attachment_id: number;
        attachment_name: string;
        status: string;
        summary: string | null;
        error_message: string | null;
        extracted_result_id: string | null;
        computed_signature: string | null;
        stored_signature: string | null;
        signature_comparison: SignatureComparisonResult | null;
        send_skipped: number | boolean;
        signature_written: number | boolean;
        created_at: string;
        updated_at: string;
      }>(
        `
          SELECT
            id, order_id, order_name, attachment_id, attachment_name, status, summary, error_message,
            extracted_result_id, computed_signature, stored_signature, signature_comparison,
            send_skipped, signature_written, created_at, updated_at
          FROM history
          WHERE order_id = ?
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `,
        [orderId, limit],
      )
    : await queryAll<{
        id: string;
        order_id: number;
        order_name: string;
        attachment_id: number;
        attachment_name: string;
        status: string;
        summary: string | null;
        error_message: string | null;
        extracted_result_id: string | null;
        computed_signature: string | null;
        stored_signature: string | null;
        signature_comparison: SignatureComparisonResult | null;
        send_skipped: number | boolean;
        signature_written: number | boolean;
        created_at: string;
        updated_at: string;
      }>(
        `
          SELECT
            id, order_id, order_name, attachment_id, attachment_name, status, summary, error_message,
            extracted_result_id, computed_signature, stored_signature, signature_comparison,
            send_skipped, signature_written, created_at, updated_at
          FROM history
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `,
        [limit],
      );

  return rows.map(mapHistoryRow);
}

function mapExtractedResult(row: {
  id: string;
  history_id: string;
  order_id: number;
  order_name: string;
  attachment_id: number;
  attachment_name: string;
  result_json: string;
  raw_text: string;
  pdf_signature: string | null;
  created_at: string;
}): ExtractedResultEntry {
  return {
    id: row.id,
    historyId: row.history_id,
    orderId: Number(row.order_id),
    orderName: row.order_name,
    attachmentId: Number(row.attachment_id),
    attachmentName: row.attachment_name,
    resultJson: safeJsonParse(row.result_json, {
      items: [],
      sectionFound: false,
      sectionText: '',
      rawText: '',
      logs: [],
    }),
    rawText: row.raw_text,
    pdfSignature: row.pdf_signature,
    createdAt: row.created_at,
  };
}

export async function insertExtractedResult(entry: {
  historyId: string;
  orderId: number;
  orderName: string;
  attachmentId: number;
  attachmentName: string;
  resultJson: unknown;
  rawText: string;
  pdfSignature?: string | null;
}) {
  const id = uuidv4();
  await execute(
    `
      INSERT INTO extracted_results (
        id, history_id, order_id, order_name, attachment_id, attachment_name, result_json, raw_text, pdf_signature
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      id,
      entry.historyId,
      entry.orderId,
      entry.orderName,
      entry.attachmentId,
      entry.attachmentName,
      JSON.stringify(entry.resultJson),
      entry.rawText,
      entry.pdfSignature || null,
    ],
  );
  await updateHistory(entry.historyId, { extractedResultId: id });
  return getExtractedResultByHistoryId(entry.historyId);
}

export async function getExtractedResultByHistoryId(historyId: string): Promise<ExtractedResultEntry | null> {
  const row = await queryOne<{
    id: string;
    history_id: string;
    order_id: number;
    order_name: string;
    attachment_id: number;
    attachment_name: string;
    result_json: string;
    raw_text: string;
    pdf_signature: string | null;
    created_at: string;
  }>(
    `
      SELECT
        id, history_id, order_id, order_name, attachment_id, attachment_name,
        result_json, raw_text, pdf_signature, created_at
      FROM extracted_results
      WHERE history_id = ?
    `,
    [historyId],
  );

  return row ? mapExtractedResult(row) : null;
}

export async function getLatestExtractedResultByOrderId(orderId: number): Promise<ExtractedResultEntry | null> {
  const row = await queryOne<{
    id: string;
    history_id: string;
    order_id: number;
    order_name: string;
    attachment_id: number;
    attachment_name: string;
    result_json: string;
    raw_text: string;
    pdf_signature: string | null;
    created_at: string;
  }>(
    `
      SELECT
        er.id, er.history_id, er.order_id, er.order_name, er.attachment_id, er.attachment_name,
        er.result_json, er.raw_text, er.pdf_signature, er.created_at
      FROM extracted_results er
      INNER JOIN history h ON h.id = er.history_id
      WHERE er.order_id = ?
      ORDER BY h.updated_at DESC, h.id DESC
      LIMIT 1
    `,
    [orderId],
  );

  return row ? mapExtractedResult(row) : null;
}

export async function getLatestExtractedResultByOrderName(orderName: string): Promise<ExtractedResultEntry | null> {
  const cleanName = String(orderName || '').trim();
  if (!cleanName) return null;
  const row = await queryOne<{
    id: string;
    history_id: string;
    order_id: number;
    order_name: string;
    attachment_id: number;
    attachment_name: string;
    result_json: string;
    raw_text: string;
    pdf_signature: string | null;
    created_at: string;
  }>(
    `
      SELECT
        er.id, er.history_id, er.order_id, er.order_name, er.attachment_id, er.attachment_name,
        er.result_json, er.raw_text, er.pdf_signature, er.created_at
      FROM extracted_results er
      INNER JOIN history h ON h.id = er.history_id
      WHERE UPPER(TRIM(er.order_name)) = UPPER(TRIM(?))
      ORDER BY h.updated_at DESC, h.id DESC
      LIMIT 1
    `,
    [cleanName],
  );

  return row ? mapExtractedResult(row) : null;
}

export async function getProcessedStockVariantIds(orderId: number, extractionSignature: string): Promise<number[]> {
  const rows = await queryAll<{ variant_id: number }>(
    `
      SELECT spi.variant_id
      FROM stock_processed_items spi
      LEFT JOIN stock_reversed_items sri ON sri.processed_item_id = spi.id
      WHERE spi.order_id = ? AND spi.extraction_signature = ? AND sri.processed_item_id IS NULL
    `,
    [orderId, extractionSignature],
  );
  return rows.map((row) => Number(row.variant_id));
}

export async function getUnreversedProcessedStockItemsForOrder(orderId: number): Promise<ProcessedStockItemEntry[]> {
  const rows = await queryAll<{
    id: string;
    order_id: number;
    extraction_signature: string;
    variant_id: number;
    normalized_color: string;
    quantity_added_meters: number;
    history_id: string | null;
    created_at: string;
  }>(
    `
      SELECT
        spi.id, spi.order_id, spi.extraction_signature, spi.variant_id,
        spi.normalized_color, spi.quantity_added_meters, spi.history_id, spi.created_at
      FROM stock_processed_items spi
      LEFT JOIN stock_reversed_items sri ON sri.processed_item_id = spi.id
      WHERE spi.order_id = ? AND sri.processed_item_id IS NULL
      ORDER BY spi.created_at DESC, spi.id DESC
    `,
    [orderId],
  );

  return rows.map((row) => ({
    id: row.id,
    orderId: Number(row.order_id),
    extractionSignature: row.extraction_signature,
    variantId: Number(row.variant_id),
    normalizedColor: row.normalized_color,
    quantityAddedMeters: Number(row.quantity_added_meters),
    historyId: row.history_id,
    createdAt: row.created_at,
  }));
}

export async function insertProcessedStockItem(entry: Omit<ProcessedStockItemEntry, 'id' | 'createdAt'>) {
  const id = uuidv4();
  const dialect = getDatabaseDialect();
  const sql =
    dialect === 'mysql'
      ? `
          INSERT IGNORE INTO stock_processed_items (
            id, order_id, extraction_signature, variant_id, normalized_color, quantity_added_meters, history_id
          )
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `
      : `
          INSERT OR IGNORE INTO stock_processed_items (
            id, order_id, extraction_signature, variant_id, normalized_color, quantity_added_meters, history_id
          )
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `;

  await execute(sql, [
    id,
    entry.orderId,
    entry.extractionSignature,
    entry.variantId,
    entry.normalizedColor,
    entry.quantityAddedMeters,
    entry.historyId || null,
  ]);
}

export async function markProcessedStockItemReversed(processedItemId: string, orderId: number) {
  const dialect = getDatabaseDialect();
  const sql =
    dialect === 'mysql'
      ? `
          INSERT IGNORE INTO stock_reversed_items (processed_item_id, order_id)
          VALUES (?, ?)
        `
      : `
          INSERT OR IGNORE INTO stock_reversed_items (processed_item_id, order_id)
          VALUES (?, ?)
        `;

  await execute(sql, [processedItemId, orderId]);
}

export async function hasPoBillUnreadableNotification(attachmentId: number) {
  const rows = await queryAll<{ attachment_id: number }>(
    `
      SELECT attachment_id
      FROM po_bill_unreadable_notifications
      WHERE attachment_id = ?
      LIMIT 1
    `,
    [attachmentId],
  );
  return rows.length > 0;
}

export async function recordPoBillUnreadableNotification(
  attachmentId: number,
  attachmentName: string,
) {
  const sql = getDatabaseDialect() === 'mysql'
    ? `
        INSERT INTO po_bill_unreadable_notifications (attachment_id, attachment_name)
        VALUES (?, ?)
        ON DUPLICATE KEY UPDATE
          attachment_name = VALUES(attachment_name)
      `
    : `
        INSERT INTO po_bill_unreadable_notifications (attachment_id, attachment_name)
        VALUES (?, ?)
        ON CONFLICT(attachment_id) DO UPDATE SET
          attachment_name = excluded.attachment_name
      `;
  await execute(sql, [attachmentId, attachmentName || '']);
}

export async function hasAiCredentialFailureNotification(
  attachmentId: number,
  failureSignature: string,
) {
  const rows = await queryAll<{ attachment_id: number }>(
    `
      SELECT attachment_id
      FROM ai_credential_failure_notifications
      WHERE attachment_id = ? AND failure_signature = ?
      LIMIT 1
    `,
    [attachmentId, failureSignature],
  );
  return rows.length > 0;
}

export async function recordAiCredentialFailureNotification(input: {
  attachmentId: number;
  failureSignature: string;
  provider: string;
  model: string;
}) {
  const sql = getDatabaseDialect() === 'mysql'
    ? `
        INSERT INTO ai_credential_failure_notifications (
          attachment_id, failure_signature, provider, model
        ) VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          provider = VALUES(provider),
          model = VALUES(model)
      `
    : `
        INSERT INTO ai_credential_failure_notifications (
          attachment_id, failure_signature, provider, model
        ) VALUES (?, ?, ?, ?)
        ON CONFLICT(attachment_id, failure_signature) DO UPDATE SET
          provider = excluded.provider,
          model = excluded.model
      `;
  await execute(sql, [
    input.attachmentId,
    input.failureSignature,
    input.provider || '',
    input.model || '',
  ]);
}

function mapPoBillProcessedDocument(row: {
  attachment_id: number;
  attachment_name: string;
  document_id: number | null;
  folder_name: string | null;
  company_name: string | null;
  purchase_order_id: number | null;
  purchase_order_name: string | null;
  vendor_bill_id: number | null;
  vendor_bill_name: string | null;
  invoice_fingerprint: string | null;
  invoice_number: string | null;
  invoice_vendor: string | null;
  invoice_total: number | null;
  status: PoBillProcessedDocumentEntry['status'];
  mode: string | null;
  summary: string | null;
  processed_at: string | null;
  updated_at: string | null;
  attempt_count: number | null;
  last_skipped_at: string | null;
}): PoBillProcessedDocumentEntry {
  return {
    attachmentId: Number(row.attachment_id),
    attachmentName: row.attachment_name,
    documentId: row.document_id === null ? null : Number(row.document_id),
    folderName: row.folder_name,
    companyName: row.company_name,
    purchaseOrderId: row.purchase_order_id === null ? null : Number(row.purchase_order_id),
    purchaseOrderName: row.purchase_order_name,
    vendorBillId: row.vendor_bill_id === null ? null : Number(row.vendor_bill_id),
    vendorBillName: row.vendor_bill_name,
    invoiceFingerprint: row.invoice_fingerprint,
    invoiceNumber: row.invoice_number,
    invoiceVendor: row.invoice_vendor,
    invoiceTotal: row.invoice_total === null ? null : Number(row.invoice_total),
    status: row.status,
    mode: row.mode,
    summary: row.summary,
    processedAt: row.processed_at,
    updatedAt: row.updated_at,
    attemptCount: row.attempt_count === null ? null : Number(row.attempt_count),
    lastSkippedAt: row.last_skipped_at,
  };
}

export async function getPoBillProcessedDocumentsByAttachmentIds(
  attachmentIds: number[],
): Promise<Record<number, PoBillProcessedDocumentEntry>> {
  const ids = [...new Set(attachmentIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
  if (ids.length === 0) {
    return {};
  }

  const placeholders = ids.map(() => '?').join(', ');
  const rows = await queryAll<Parameters<typeof mapPoBillProcessedDocument>[0]>(
    `
      SELECT
        attachment_id,
        attachment_name,
        document_id,
        folder_name,
        company_name,
        purchase_order_id,
        purchase_order_name,
        vendor_bill_id,
        vendor_bill_name,
        invoice_fingerprint,
        invoice_number,
        invoice_vendor,
        invoice_total,
        status,
        mode,
        summary,
        processed_at,
        updated_at,
        attempt_count,
        last_skipped_at
      FROM po_bill_processed_documents
      WHERE attachment_id IN (${placeholders})
    `,
    ids,
  );

  return rows.reduce<Record<number, PoBillProcessedDocumentEntry>>((acc, row) => {
    const entry = mapPoBillProcessedDocument(row);
    acc[entry.attachmentId] = entry;
    return acc;
  }, {});
}

export async function resetPoBillExhaustedDocuments(): Promise<number> {
  const result = await execute(
    `UPDATE po_bill_processed_documents
     SET attempt_count = 0, updated_at = CURRENT_TIMESTAMP
     WHERE status NOT IN ('processed', 'processed_with_warnings', 'delivery_note')`,
  );
  return result.affectedRows || 0;
}

export async function getPoBillProcessedDocumentsByInvoiceFingerprint(
  invoiceFingerprint: string | null | undefined,
): Promise<PoBillProcessedDocumentEntry[]> {
  const fingerprint = String(invoiceFingerprint || '').trim();
  if (!fingerprint) {
    return [];
  }

  const rows = await queryAll<Parameters<typeof mapPoBillProcessedDocument>[0]>(
    `
      SELECT
        attachment_id,
        attachment_name,
        document_id,
        folder_name,
        company_name,
        purchase_order_id,
        purchase_order_name,
        vendor_bill_id,
        vendor_bill_name,
        invoice_fingerprint,
        invoice_number,
        invoice_vendor,
        invoice_total,
        status,
        mode,
        summary,
        processed_at,
        updated_at,
        attempt_count,
        last_skipped_at
      FROM po_bill_processed_documents
      WHERE invoice_fingerprint = ?
      ORDER BY processed_at DESC, updated_at DESC
    `,
    [fingerprint],
  );

  return rows.map(mapPoBillProcessedDocument);
}

export async function getLatestPoBillProcessedDocumentsByPurchaseOrderIds(
  purchaseOrderIds: number[],
): Promise<Record<number, PoBillProcessedDocumentEntry>> {
  const ids = [...new Set(purchaseOrderIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
  if (ids.length === 0) {
    return {};
  }

  const placeholders = ids.map(() => '?').join(', ');
  const rows = await queryAll<Parameters<typeof mapPoBillProcessedDocument>[0]>(
    `
      SELECT
        attachment_id,
        attachment_name,
        document_id,
        folder_name,
        company_name,
        purchase_order_id,
        purchase_order_name,
        vendor_bill_id,
        vendor_bill_name,
        invoice_fingerprint,
        invoice_number,
        invoice_vendor,
        invoice_total,
        status,
        mode,
        summary,
        processed_at,
        updated_at,
        attempt_count,
        last_skipped_at
      FROM po_bill_processed_documents
      WHERE purchase_order_id IN (${placeholders})
      ORDER BY processed_at DESC, updated_at DESC
    `,
    ids,
  );

  return rows.reduce<Record<number, PoBillProcessedDocumentEntry>>((acc, row) => {
    const entry = mapPoBillProcessedDocument(row);
    if (entry.purchaseOrderId && !acc[entry.purchaseOrderId]) {
      acc[entry.purchaseOrderId] = entry;
    }
    return acc;
  }, {});
}

export async function upsertPoBillProcessedDocument(entry: PoBillProcessedDocumentEntry) {
  const dialect = getDatabaseDialect();
  const values = [
    entry.attachmentId,
    entry.attachmentName || '',
    entry.documentId || null,
    entry.folderName || null,
    entry.companyName || null,
    entry.purchaseOrderId || null,
    entry.purchaseOrderName || null,
    entry.vendorBillId || null,
    entry.vendorBillName || null,
    entry.invoiceFingerprint || null,
    entry.invoiceNumber || null,
    entry.invoiceVendor || null,
    entry.invoiceTotal ?? null,
    entry.status,
    entry.mode || null,
    entry.summary || null,
  ];

  if (dialect === 'mysql') {
    await execute(
      `
        INSERT INTO po_bill_processed_documents (
          attachment_id,
          attachment_name,
          document_id,
          folder_name,
          company_name,
          purchase_order_id,
          purchase_order_name,
          vendor_bill_id,
          vendor_bill_name,
          invoice_fingerprint,
          invoice_number,
          invoice_vendor,
          invoice_total,
          status,
          mode,
          summary
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          attachment_name = VALUES(attachment_name),
          document_id = VALUES(document_id),
          folder_name = VALUES(folder_name),
          company_name = VALUES(company_name),
          purchase_order_id = VALUES(purchase_order_id),
          purchase_order_name = VALUES(purchase_order_name),
          vendor_bill_id = VALUES(vendor_bill_id),
          vendor_bill_name = VALUES(vendor_bill_name),
          invoice_fingerprint = VALUES(invoice_fingerprint),
          invoice_number = VALUES(invoice_number),
          invoice_vendor = VALUES(invoice_vendor),
          invoice_total = VALUES(invoice_total),
          status = VALUES(status),
          mode = VALUES(mode),
          summary = VALUES(summary),
          processed_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP,
          attempt_count = attempt_count + 1,
          last_skipped_at = IF(VALUES(status) IN ('skipped', 'failed'), CURRENT_TIMESTAMP, last_skipped_at)
      `,
      values,
    );
    return;
  }

  await execute(
    `
      INSERT INTO po_bill_processed_documents (
        attachment_id,
        attachment_name,
        document_id,
        folder_name,
        company_name,
        purchase_order_id,
        purchase_order_name,
        vendor_bill_id,
        vendor_bill_name,
        invoice_fingerprint,
        invoice_number,
        invoice_vendor,
        invoice_total,
        status,
        mode,
        summary
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(attachment_id) DO UPDATE SET
        attachment_name = excluded.attachment_name,
        document_id = excluded.document_id,
        folder_name = excluded.folder_name,
        company_name = excluded.company_name,
        purchase_order_id = excluded.purchase_order_id,
        purchase_order_name = excluded.purchase_order_name,
        vendor_bill_id = excluded.vendor_bill_id,
        vendor_bill_name = excluded.vendor_bill_name,
        invoice_fingerprint = excluded.invoice_fingerprint,
        invoice_number = excluded.invoice_number,
        invoice_vendor = excluded.invoice_vendor,
        invoice_total = excluded.invoice_total,
        status = excluded.status,
        mode = excluded.mode,
        summary = excluded.summary,
        processed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP,
        attempt_count = attempt_count + 1,
        last_skipped_at = CASE WHEN excluded.status IN ('skipped', 'failed') THEN CURRENT_TIMESTAMP ELSE last_skipped_at END
    `,
    values,
  );
}

export async function acquirePoBillProcessingLock(attachmentId: number): Promise<boolean> {
  const safeAttachmentId = Number(attachmentId);
  if (!Number.isSafeInteger(safeAttachmentId) || safeAttachmentId <= 0) {
    return false;
  }

  if (getDatabaseDialect() === 'mysql') {
    await execute(
      `
        DELETE FROM po_bill_processing_locks
        WHERE acquired_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 2 HOUR)
      `,
    );
  } else {
    await execute(
      `
        DELETE FROM po_bill_processing_locks
        WHERE datetime(acquired_at) < datetime('now', '-2 hours')
      `,
    );
  }

  const sql =
    getDatabaseDialect() === 'mysql'
      ? `
          INSERT IGNORE INTO po_bill_processing_locks (attachment_id)
          VALUES (?)
        `
      : `
          INSERT OR IGNORE INTO po_bill_processing_locks (attachment_id)
          VALUES (?)
        `;
  const result = await execute(sql, [safeAttachmentId]);
  return result.affectedRows > 0;
}

export async function releasePoBillProcessingLock(attachmentId: number) {
  await execute(
    `
      DELETE FROM po_bill_processing_locks
      WHERE attachment_id = ?
    `,
    [attachmentId],
  );
}

export async function acquireStockProcessingLock(orderId: number, extractionSignature: string): Promise<boolean> {
  if (getDatabaseDialect() === 'mysql') {
    await execute(
      `
        DELETE FROM stock_processing_locks
        WHERE acquired_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 2 HOUR)
      `,
    );
  } else {
    await execute(
      `
        DELETE FROM stock_processing_locks
        WHERE datetime(acquired_at) < datetime('now', '-2 hours')
      `,
    );
  }

  const lockKey = `${orderId}:${extractionSignature}`;
  const sql =
    getDatabaseDialect() === 'mysql'
      ? `
          INSERT IGNORE INTO stock_processing_locks (lock_key, order_id, extraction_signature)
          VALUES (?, ?, ?)
        `
      : `
          INSERT OR IGNORE INTO stock_processing_locks (lock_key, order_id, extraction_signature)
          VALUES (?, ?, ?)
        `;
  const result = await execute(sql, [lockKey, orderId, extractionSignature]);
  return result.affectedRows > 0;
}

export async function releaseStockProcessingLock(orderId: number, extractionSignature: string) {
  await execute(
    `
      DELETE FROM stock_processing_locks
      WHERE lock_key = ?
    `,
    [`${orderId}:${extractionSignature}`],
  );
}

export async function isStockProcessingLocked(orderId: number, extractionSignature: string): Promise<boolean> {
  const row = await queryOne<{ lock_key: string }>(
    `
      SELECT lock_key
      FROM stock_processing_locks
      WHERE lock_key = ?
    `,
    [`${orderId}:${extractionSignature}`],
  );
  return Boolean(row);
}

export async function insertAuthLoginChallenge(entry: {
  email: string;
  codeHash: string;
  redirectPath: string;
  expiresAt: string;
  attemptsRemaining: number;
  requestedIp?: string;
}) {
  const id = uuidv4();
  await execute(
    `
      INSERT INTO auth_login_challenges (
        id, email, code_hash, redirect_path, expires_at, attempts_remaining, requested_ip
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
    [id, entry.email, entry.codeHash, entry.redirectPath, entry.expiresAt, entry.attemptsRemaining, entry.requestedIp || null],
  );
  return id;
}

export async function getLatestActiveAuthLoginChallenge(email: string): Promise<AuthLoginChallengeEntry | null> {
  const otpTtlMinutes = Math.max(1, Number(env.AUTH_OTP_TTL_MINUTES || 10));
  const sql =
    getDatabaseDialect() === 'mysql'
      ? `
          SELECT
            id, email, code_hash, redirect_path, expires_at, attempts_remaining, consumed_at, requested_ip, created_at
          FROM auth_login_challenges
          WHERE email = ?
            AND consumed_at IS NULL
            AND (
              expires_at >= CURRENT_TIMESTAMP
              OR (expires_at < created_at AND DATE_ADD(created_at, INTERVAL ? MINUTE) >= CURRENT_TIMESTAMP)
            )
          ORDER BY created_at DESC, id DESC
          LIMIT 1
        `
      : `
          SELECT
            id, email, code_hash, redirect_path, expires_at, attempts_remaining, consumed_at, requested_ip, created_at
          FROM auth_login_challenges
          WHERE email = ?
            AND consumed_at IS NULL
            AND (
              datetime(expires_at) >= datetime('now')
              OR (datetime(expires_at) < datetime(created_at) AND datetime(created_at, '+' || ? || ' minutes') >= datetime('now'))
            )
          ORDER BY created_at DESC, id DESC
          LIMIT 1
        `;
  const row = await queryOne<{
    id: string;
    email: string;
    code_hash: string;
    redirect_path: string;
    expires_at: string;
    attempts_remaining: number;
    consumed_at: string | null;
    requested_ip: string | null;
    created_at: string;
  }>(sql, [email, otpTtlMinutes]);

  if (!row) {
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    codeHash: row.code_hash,
    redirectPath: row.redirect_path,
    expiresAt: row.expires_at,
    attemptsRemaining: Number(row.attempts_remaining),
    consumedAt: row.consumed_at,
    requestedIp: row.requested_ip,
    createdAt: row.created_at,
  };
}

export async function updateAuthLoginChallenge(id: string, patch: { attemptsRemaining?: number; consumed?: boolean }) {
  const current = await queryOne<{ attempts_remaining: number; consumed_at: string | null }>(
    `
      SELECT attempts_remaining, consumed_at
      FROM auth_login_challenges
      WHERE id = ?
    `,
    [id],
  );

  if (!current) {
    return;
  }

  await execute(
    `
      UPDATE auth_login_challenges
      SET
        attempts_remaining = ?,
        consumed_at = CASE
          WHEN ? = 1 THEN COALESCE(consumed_at, CURRENT_TIMESTAMP)
          ELSE consumed_at
        END
      WHERE id = ?
    `,
    [patch.attemptsRemaining ?? Number(current.attempts_remaining), patch.consumed ? 1 : 0, id],
  );
}

export async function consumeAllAuthChallengesForEmail(email: string) {
  await execute(
    `
      UPDATE auth_login_challenges
      SET consumed_at = COALESCE(consumed_at, CURRENT_TIMESTAMP)
      WHERE email = ? AND consumed_at IS NULL
    `,
    [email],
  );
}

export async function insertAuthSession(entry: {
  email: string;
  role?: AuthRole;
  apps?: AppFeature[];
  csrfToken: string;
  userAgentHash: string;
  ipAddress?: string;
  expiresAt: string;
}) {
  const id = uuidv4();
  await execute(
    `
      INSERT INTO auth_sessions (
        id, email, role, apps, csrf_token, user_agent_hash, ip_address, expires_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [id, entry.email, entry.role || 'user', entry.apps ? JSON.stringify(entry.apps) : null, entry.csrfToken, entry.userAgentHash, entry.ipAddress || null, entry.expiresAt],
  );
  return id;
}

export async function getAuthSession(id: string): Promise<AuthSessionEntry | null> {
  const row = await queryOne<{
    id: string;
    email: string;
    role: AuthRole;
    apps: string | null;
    csrf_token: string;
    user_agent_hash: string;
    ip_address: string | null;
    expires_at: string;
    revoked_at: string | null;
    created_at: string;
    last_seen_at: string;
  }>(
    `
      SELECT
        id, email, role, apps, csrf_token, user_agent_hash, ip_address, expires_at, revoked_at, created_at, last_seen_at
      FROM auth_sessions
      WHERE id = ?
    `,
    [id],
  );

  if (!row) {
    return null;
  }

  return {
    id: row.id,
    user: {
      email: row.email,
      role: row.role || 'user',
      apps: row.apps ? JSON.parse(row.apps) : mapLegacyRoleToApps(row.role),
    },
    csrfToken: row.csrf_token,
    userAgentHash: row.user_agent_hash,
    ipAddress: row.ip_address,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  };
}

export async function touchAuthSession(id: string, expiresAt: string) {
  await execute(
    `
      UPDATE auth_sessions
      SET
        expires_at = ?,
        last_seen_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revoked_at IS NULL
    `,
    [expiresAt, id],
  );
}

export async function revokeAuthSession(id: string) {
  await execute(
    `
      UPDATE auth_sessions
      SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP)
      WHERE id = ?
    `,
    [id],
  );
}

export async function revokeExpiredAuthSessions() {
  const sql =
    getDatabaseDialect() === 'mysql'
      ? `
          UPDATE auth_sessions
          SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP)
          WHERE revoked_at IS NULL AND expires_at < CURRENT_TIMESTAMP
        `
      : `
          UPDATE auth_sessions
          SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP)
          WHERE revoked_at IS NULL AND datetime(expires_at) < datetime('now')
        `;
  await execute(sql);
}

export async function insertAuthAttempt(entry: {
  scope: string;
  email?: string | null;
  ipAddress?: string | null;
  success: boolean;
}) {
  await execute(
    `
      INSERT INTO auth_attempts (id, scope, email, ip_address, success)
      VALUES (?, ?, ?, ?, ?)
    `,
    [uuidv4(), entry.scope, entry.email || null, entry.ipAddress || null, entry.success ? 1 : 0],
  );
}

export async function countRecentAuthAttempts(
  scope: string,
  windowMinutes: number,
  filters: { email?: string; ipAddress?: string; success?: boolean } = {},
) {
  const conditions = ['scope = ?'];
  const parameters: Array<string | number> = [scope];

  if (getDatabaseDialect() === 'mysql') {
    conditions.push('created_at >= ?');
    parameters.push(nowMinusMinutesIso(windowMinutes));
  } else {
    conditions.push(`datetime(created_at) >= datetime('now', ?)`);
    parameters.push(`-${Math.max(1, windowMinutes)} minutes`);
  }

  if (filters.email) {
    conditions.push('email = ?');
    parameters.push(filters.email);
  }

  if (filters.ipAddress) {
    conditions.push('ip_address = ?');
    parameters.push(filters.ipAddress);
  }

  if (filters.success !== undefined) {
    conditions.push('success = ?');
    parameters.push(filters.success ? 1 : 0);
  }

  const row = await queryOne<{ attempt_count: number }>(
    `
      SELECT COUNT(*) as attempt_count
      FROM auth_attempts
      WHERE ${conditions.join(' AND ')}
    `,
    parameters,
  );
  return Number(row?.attempt_count || 0);
}

function mapAuthLoginEvent(row: {
  id: string;
  email: string | null;
  role: AuthRole | null;
  event_type: AuthLoginEventEntry['eventType'];
  auth_method: string | null;
  success: number | boolean;
  ip_address: string | null;
  location_label: string | null;
  location_source: string | null;
  user_agent: string | null;
  detail: string | null;
  created_at: string;
}): AuthLoginEventEntry {
  return {
    id: row.id,
    email: row.email,
    role: row.role ? row.role : null,
    eventType: row.event_type,
    authMethod: row.auth_method,
    success: Boolean(row.success),
    ipAddress: row.ip_address,
    locationLabel: row.location_label,
    locationSource: row.location_source,
    userAgent: row.user_agent,
    detail: row.detail,
    createdAt: row.created_at,
  };
}

export async function insertAuthLoginEvent(entry: {
  email?: string | null;
  role?: AuthRole | null;
  eventType: AuthLoginEventEntry['eventType'];
  authMethod?: string | null;
  success: boolean;
  ipAddress?: string | null;
  locationLabel?: string | null;
  locationSource?: string | null;
  userAgent?: string | null;
  detail?: string | null;
}) {
  await execute(
    `
      INSERT INTO auth_login_events (
        id, email, role, event_type, auth_method, success, ip_address,
        location_label, location_source, user_agent, detail
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      uuidv4(),
      entry.email || null,
      entry.role || null,
      entry.eventType,
      entry.authMethod || null,
      entry.success ? 1 : 0,
      entry.ipAddress || null,
      entry.locationLabel || null,
      entry.locationSource || null,
      entry.userAgent || null,
      entry.detail || null,
    ],
  );
}

export async function getRecentAuthLoginEvents(limit = 50): Promise<AuthLoginEventEntry[]> {
  const rows = await queryAll<Parameters<typeof mapAuthLoginEvent>[0]>(
    `
      SELECT
        id, email, role, event_type, auth_method, success, ip_address,
        location_label, location_source, user_agent, detail, created_at
      FROM auth_login_events
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `,
    [limit],
  );

  return rows.map(mapAuthLoginEvent);
}

export async function getAuthUserLastSeenByEmail(): Promise<Record<string, string>> {
  const rows = await queryAll<{ email: string; last_seen_at: string }>(
    `
      SELECT email, MAX(last_seen_at) AS last_seen_at
      FROM auth_sessions
      GROUP BY email
    `,
  );

  return Object.fromEntries(rows.map((row) => [String(row.email || '').toLowerCase(), row.last_seen_at]));
}

function mapLegacyRoleToApps(role: string | undefined): AppFeature[] {
  if (!role || role === 'admin' || role === 'user') return [];
  if (role === 'finance') return ['mpesa', 'po-automation', 'purchase-orders', 'invoice-parser', 'extractions'];
  if (role === 'operations') return ['sales-orders', 'purchase-orders', 'extractions', 'jobs'];
  if (role === 'operator') return ['shop-floor'];
  if (role === 'viewer') return [];
  return [];
}

export async function upsertApprovedAuthUser(
  email: string,
  role: AuthRole = 'user',
  apps?: AppFeature[],
  active = true,
  passwordHash?: string | null,
) {
  const dialect = getDatabaseDialect();
  const appsJson = apps ? JSON.stringify(apps) : null;
  if (dialect === 'mysql') {
    await execute(
      `
        INSERT INTO auth_approved_users (email, role, apps, active, password_hash)
        VALUES (?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          role = VALUES(role),
          apps = VALUES(apps),
          active = VALUES(active),
          password_hash = COALESCE(VALUES(password_hash), password_hash),
          updated_at = CURRENT_TIMESTAMP
      `,
      [email.toLowerCase(), role, appsJson, active ? 1 : 0, passwordHash || null],
    );
  } else {
    await execute(
      `
        INSERT INTO auth_approved_users (email, role, apps, active, password_hash)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET
          role = excluded.role,
          apps = excluded.apps,
          active = excluded.active,
          password_hash = COALESCE(excluded.password_hash, auth_approved_users.password_hash),
          updated_at = CURRENT_TIMESTAMP
      `,
      [email.toLowerCase(), role, appsJson, active ? 1 : 0, passwordHash || null],
    );
  }
}

function parseDbActiveFlag(val: unknown): boolean {
  if (val === true || val === 1 || val === '1') return true;
  if (typeof val === 'string' && val.trim().toLowerCase() === 'true') return true;
  return false;
}

export async function getApprovedAuthUserByEmail(email: string): Promise<AuthApprovedUser | null> {
  const row = await queryOne<{
    email: string;
    role: AuthRole;
    apps: string | null;
    active: number | boolean;
    password_hash: string | null;
    created_at: string;
    updated_at: string;
  }>(
    `
      SELECT email, role, apps, active, password_hash, created_at, updated_at
      FROM auth_approved_users
      WHERE email = ?
    `,
    [email.toLowerCase()],
  );

  if (!row) {
    return null;
  }

  return {
    email: row.email,
    role: row.role || 'user',
    apps: row.apps ? JSON.parse(row.apps) : mapLegacyRoleToApps(row.role),
    active: parseDbActiveFlag(row.active),
    passwordHash: row.password_hash || null,
    hasPassword: Boolean(row.password_hash),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getApprovedAuthUsers(): Promise<AuthApprovedUser[]> {
  const rows = await queryAll<{
    email: string;
    role: AuthRole;
    apps: string | null;
    active: number | boolean;
    password_hash: string | null;
    created_at: string;
    updated_at: string;
  }>(
    `
      SELECT email, role, apps, active, password_hash, created_at, updated_at
      FROM auth_approved_users
      ORDER BY active DESC, email ASC
    `,
  );

  return rows.map((row) => ({
    email: row.email,
    role: row.role || 'user',
    apps: row.apps ? JSON.parse(row.apps) : mapLegacyRoleToApps(row.role),
    active: parseDbActiveFlag(row.active),
    passwordHash: null,
    hasPassword: Boolean(row.password_hash),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export async function countApprovedAuthUsers(): Promise<number> {
  const row = await queryOne<{ total_count: number }>(
    `
      SELECT COUNT(*) AS total_count
      FROM auth_approved_users
    `,
  );
  return Number(row?.total_count || 0);
}

export async function getAppUserProfile(email: string): Promise<{ email: string; displayName: string; odooEmployeeId: number | null; photoUrl: string | null; syncedAt: string } | null> {
  const row = await queryOne<{ email: string; display_name: string; odoo_employee_id: number | null; photo_url?: string | null; synced_at: string }>(
    'SELECT email, display_name, odoo_employee_id, photo_url, synced_at FROM app_user_profiles WHERE email = ?',
    [email.trim().toLowerCase()],
  );
  return row ? { email: row.email, displayName: row.display_name, odooEmployeeId: row.odoo_employee_id, photoUrl: row.photo_url || null, syncedAt: row.synced_at } : null;
}

export async function saveAppUserProfile(input: { email: string; displayName: string; odooEmployeeId?: number | null; photoUrl?: string | null }) {
  const params = [input.email.trim().toLowerCase(), input.displayName.trim(), input.odooEmployeeId || null, input.photoUrl || null];
  if (getDatabaseDialect() === 'mysql') {
    await execute(`INSERT INTO app_user_profiles (email, display_name, odoo_employee_id, photo_url, synced_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), odoo_employee_id = COALESCE(VALUES(odoo_employee_id), odoo_employee_id), photo_url = COALESCE(VALUES(photo_url), photo_url), synced_at = CURRENT_TIMESTAMP`, params);
  } else {
    await execute(`INSERT INTO app_user_profiles (email, display_name, odoo_employee_id, photo_url, synced_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(email) DO UPDATE SET display_name = excluded.display_name, odoo_employee_id = COALESCE(excluded.odoo_employee_id, odoo_employee_id), photo_url = COALESCE(excluded.photo_url, photo_url), synced_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP`, params);
  }
}

export async function getAllAppUserProfiles(): Promise<Map<string, { displayName: string; photoUrl: string | null }>> {
  const rows = await queryAll<{ email: string; display_name: string; photo_url: string | null }>(
    'SELECT email, display_name, photo_url FROM app_user_profiles',
  );
  const map = new Map<string, { displayName: string; photoUrl: string | null }>();
  for (const r of rows) {
    if (r.email) {
      map.set(r.email.trim().toLowerCase(), {
        displayName: r.display_name,
        photoUrl: r.photo_url || null,
      });
    }
  }
  return map;
}

export async function updateUserPhoto(email: string, photoUrl: string | null) {
  const cleanEmail = email.trim().toLowerCase();
  const existing = await getAppUserProfile(cleanEmail);
  if (existing) {
    await execute('UPDATE app_user_profiles SET photo_url = ?, updated_at = CURRENT_TIMESTAMP WHERE email = ?', [photoUrl || null, cleanEmail]);
  } else {
    const displayName = cleanEmail.split('@')[0].replace(/[._-]+/g, ' ').replace(/\d+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()) || cleanEmail;
    await saveAppUserProfile({ email: cleanEmail, displayName, photoUrl });
  }
  await updateShopFloorOperatorPhoto(cleanEmail, photoUrl).catch(() => {});
}

export interface ShopFloorOperatorEntry {
  id: number;
  name: string;
  jobTitle: string | null;
  department: string | null;
  workEmail: string | null;
  mobilePhone: string | null;
  userId: number | null;
  userName: string | null;
  photoUrl: string | null;
  checkedIn: boolean;
  checkedOut: boolean;
  checkInTime: string | null;
  assignedItems: Array<{
    id: string;
    itemName: string;
    assignedDate: string;
    quantity: number;
  }>;
  priority: number;
  active: boolean;
  syncedAt?: string | null;
  pin?: string | null;
}

let shopFloorOperatorsRamCache: { data: ShopFloorOperatorEntry[]; freshUntil: number } | null = null;

export function invalidateShopFloorOperatorsRamCache() {
  shopFloorOperatorsRamCache = null;
}

export async function getShopFloorOperatorsFromDb(): Promise<ShopFloorOperatorEntry[]> {
  const now = Date.now();
  if (shopFloorOperatorsRamCache && shopFloorOperatorsRamCache.freshUntil > now) {
    return shopFloorOperatorsRamCache.data;
  }
  try {
    const rows = await queryAll<any>(`
      SELECT id, name, job_title, department, work_email, mobile_phone, user_id, user_name, photo_url,
             checked_in, checked_out, check_in_time, assigned_items_json, priority, active, synced_at, pin
      FROM shop_floor_operators
      WHERE active = 1
      ORDER BY priority ASC, name ASC
    `);
    const result: ShopFloorOperatorEntry[] = rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name || ''),
      jobTitle: r.job_title ? String(r.job_title) : null,
      department: r.department ? String(r.department) : null,
      workEmail: r.work_email ? String(r.work_email) : null,
      mobilePhone: r.mobile_phone ? String(r.mobile_phone) : null,
      userId: r.user_id ? Number(r.user_id) : null,
      userName: r.user_name ? String(r.user_name) : (r.name || ''),
      photoUrl: r.photo_url ? String(r.photo_url) : null,
      checkedIn: Boolean(r.checked_in),
      checkedOut: Boolean(r.checked_out),
      checkInTime: r.check_in_time ? String(r.check_in_time) : null,
      assignedItems: (() => {
        try {
          return r.assigned_items_json ? JSON.parse(r.assigned_items_json) : [];
        } catch {
          return [];
        }
      })(),
      priority: Number(r.priority || 2),
      active: Boolean(r.active),
      syncedAt: formatDbDateString(r.synced_at),
      pin: r.pin ? String(r.pin).trim() : null,
    })).filter((op) => !isExcludedFromOperators({ name: op.name, workEmail: op.workEmail }));
    shopFloorOperatorsRamCache = { data: result, freshUntil: now + 30 * 1000 };
    return result;
  } catch (_err) {
    return [];
  }
}

export async function upsertShopFloorOperators(operators: ShopFloorOperatorEntry[]) {
  if (!operators.length) return;
  invalidateShopFloorOperatorsRamCache();
  for (const op of operators) {
    const params = [
      op.id,
      op.name,
      op.jobTitle || null,
      op.department || null,
      op.workEmail ? op.workEmail.trim().toLowerCase() : null,
      op.mobilePhone || null,
      op.userId || null,
      op.userName || op.name,
      op.photoUrl || null,
      op.checkedIn ? 1 : 0,
      op.checkedOut ? 1 : 0,
      op.checkInTime || null,
      JSON.stringify(op.assignedItems || []),
      op.priority ?? 2,
      op.active !== false ? 1 : 0,
      op.pin ? op.pin.trim() : null,
    ];
    if (getDatabaseDialect() === 'mysql') {
      await execute(`
        INSERT INTO shop_floor_operators (
          id, name, job_title, department, work_email, mobile_phone, user_id, user_name, photo_url,
          checked_in, checked_out, check_in_time, assigned_items_json, priority, active, pin, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          job_title = VALUES(job_title),
          department = VALUES(department),
          work_email = VALUES(work_email),
          mobile_phone = VALUES(mobile_phone),
          user_id = VALUES(user_id),
          user_name = VALUES(user_name),
          photo_url = COALESCE(VALUES(photo_url), photo_url),
          checked_in = VALUES(checked_in),
          checked_out = VALUES(checked_out),
          check_in_time = VALUES(check_in_time),
          assigned_items_json = VALUES(assigned_items_json),
          priority = VALUES(priority),
          active = VALUES(active),
          pin = COALESCE(VALUES(pin), pin),
          synced_at = CURRENT_TIMESTAMP
      `, params);
    } else {
      await execute(`
        INSERT INTO shop_floor_operators (
          id, name, job_title, department, work_email, mobile_phone, user_id, user_name, photo_url,
          checked_in, checked_out, check_in_time, assigned_items_json, priority, active, pin, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          job_title = excluded.job_title,
          department = excluded.department,
          work_email = excluded.work_email,
          mobile_phone = excluded.mobile_phone,
          user_id = excluded.user_id,
          user_name = excluded.user_name,
          photo_url = COALESCE(excluded.photo_url, photo_url),
          checked_in = excluded.checked_in,
          checked_out = excluded.checked_out,
          check_in_time = excluded.check_in_time,
          assigned_items_json = excluded.assigned_items_json,
          priority = excluded.priority,
          active = excluded.active,
          pin = COALESCE(excluded.pin, pin),
          synced_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      `, params);
    }
  }
}

export async function getShopFloorOperatorByPin(pin: string): Promise<ShopFloorOperatorEntry | null> {
  const cleanPin = String(pin || '').trim();
  if (!cleanPin) return null;
  const rows = await queryAll<any>(`
    SELECT id, name, job_title, department, work_email, mobile_phone, user_id, user_name, photo_url,
           checked_in, checked_out, check_in_time, assigned_items_json, priority, active, synced_at, pin
    FROM shop_floor_operators
    WHERE active = 1 AND pin = ?
    LIMIT 1
  `, [cleanPin]);
  if (!rows.length) return null;
  const r = rows[0];
  return {
    id: Number(r.id),
    name: String(r.name || ''),
    jobTitle: r.job_title ? String(r.job_title) : null,
    department: r.department ? String(r.department) : null,
    workEmail: r.work_email ? String(r.work_email) : null,
    mobilePhone: r.mobile_phone ? String(r.mobile_phone) : null,
    userId: r.user_id ? Number(r.user_id) : null,
    userName: r.user_name ? String(r.user_name) : (r.name || ''),
    photoUrl: r.photo_url ? String(r.photo_url) : null,
    checkedIn: Boolean(r.checked_in),
    checkedOut: Boolean(r.checked_out),
    checkInTime: r.check_in_time ? String(r.check_in_time) : null,
    assignedItems: (() => {
      try {
        return r.assigned_items_json ? JSON.parse(r.assigned_items_json) : [];
      } catch {
        return [];
      }
    })(),
    priority: Number(r.priority || 2),
    active: Boolean(r.active),
    syncedAt: formatDbDateString(r.synced_at),
    pin: r.pin ? String(r.pin).trim() : null,
  };
}

export async function deactivateShopFloorOperatorsNotIn(activeIds: number[]) {
  invalidateShopFloorOperatorsRamCache();
  if (!activeIds.length) {
    await execute('UPDATE shop_floor_operators SET active = 0, updated_at = CURRENT_TIMESTAMP');
    return;
  }
  const placeholders = activeIds.map(() => '?').join(', ');
  await execute(`UPDATE shop_floor_operators SET active = 0, updated_at = CURRENT_TIMESTAMP WHERE id NOT IN (${placeholders})`, activeIds);
}

export async function updateShopFloorOperatorPhoto(emailOrId: string | number, photoUrl: string | null) {
  invalidateShopFloorOperatorsRamCache();
  if (typeof emailOrId === 'number' || /^\d+$/.test(String(emailOrId).trim())) {
    const id = Number(emailOrId);
    await execute(
      'UPDATE shop_floor_operators SET photo_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [photoUrl || null, id],
    );
  } else {
    const cleanEmail = String(emailOrId).trim().toLowerCase();
    await execute(
      'UPDATE shop_floor_operators SET photo_url = ?, updated_at = CURRENT_TIMESTAMP WHERE LOWER(work_email) = ?',
      [photoUrl || null, cleanEmail],
    );
  }
}

export interface StockProductMirrorEntry {
  productId: number;
  productName: string;
  availableQty: number;
  freeQty: number;
  forecastQty: number;
  incomingQty: number;
  outgoingQty: number;
  warehouseId: number | null;
  syncedAt: string | null;
  syncStatus: string;
  syncError: string | null;
}

export async function getStockProductMirror(): Promise<StockProductMirrorEntry[]> {
  const rows = await queryAll<any>(`SELECT product_id, product_name, available_qty, free_qty, forecast_qty,
    incoming_qty, outgoing_qty, warehouse_id, synced_at, sync_status, sync_error
    FROM stock_product_mirror ORDER BY product_name ASC`);
  return rows.map((row) => ({
    productId: Number(row.product_id), productName: String(row.product_name || ''),
    availableQty: Number(row.available_qty || 0), freeQty: Number(row.free_qty || 0),
    forecastQty: Number(row.forecast_qty || 0), incomingQty: Number(row.incoming_qty || 0),
    outgoingQty: Number(row.outgoing_qty || 0), warehouseId: row.warehouse_id == null ? null : Number(row.warehouse_id),
    // MySQL/MariaDB may deserialize legacy zero dates as Invalid Date objects.
    // Treat those as an absent sync timestamp so the stock mirror can refresh
    // instead of failing the whole Board Intake page with "Invalid time value".
    syncedAt: formatDbDateString(row.synced_at),
    syncStatus: String(row.sync_status || 'pending'),
    syncError: row.sync_error ? String(row.sync_error) : null,
  }));
}

export async function upsertStockProductMirror(entries: Array<Omit<StockProductMirrorEntry, 'syncStatus' | 'syncError'> & { syncStatus?: string; syncError?: string | null }>) {
  for (const entry of entries) {
    const params = [entry.productId, entry.productName, entry.availableQty, entry.freeQty, entry.forecastQty,
      entry.incomingQty, entry.outgoingQty, entry.warehouseId, entry.syncedAt, entry.syncStatus || 'current', entry.syncError || null];
    if (getDatabaseDialect() === 'mysql') {
      await execute(`INSERT INTO stock_product_mirror (product_id, product_name, available_qty, free_qty, forecast_qty, incoming_qty, outgoing_qty, warehouse_id, synced_at, sync_status, sync_error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE product_name=VALUES(product_name), available_qty=VALUES(available_qty), free_qty=VALUES(free_qty), forecast_qty=VALUES(forecast_qty), incoming_qty=VALUES(incoming_qty), outgoing_qty=VALUES(outgoing_qty), warehouse_id=VALUES(warehouse_id), synced_at=VALUES(synced_at), sync_status=VALUES(sync_status), sync_error=VALUES(sync_error)`, params);
    } else {
      await execute(`INSERT INTO stock_product_mirror (product_id, product_name, available_qty, free_qty, forecast_qty, incoming_qty, outgoing_qty, warehouse_id, synced_at, sync_status, sync_error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(product_id) DO UPDATE SET product_name=excluded.product_name, available_qty=excluded.available_qty, free_qty=excluded.free_qty, forecast_qty=excluded.forecast_qty, incoming_qty=excluded.incoming_qty, outgoing_qty=excluded.outgoing_qty, warehouse_id=excluded.warehouse_id, synced_at=excluded.synced_at, sync_status=excluded.sync_status, sync_error=excluded.sync_error, updated_at=CURRENT_TIMESTAMP`, params);
    }
  }
}

export async function removeStockProductsNotIn(productIds: number[]) {
  if (!productIds.length) {
    await execute(`DELETE FROM stock_product_mirror`);
    return;
  }
  const placeholders = productIds.map(() => '?').join(', ');
  await execute(`DELETE FROM stock_product_mirror WHERE product_id NOT IN (${placeholders})`, productIds);
}

export async function updateStockProductMirrorQuantity(productId: number, availableQty: number, productName?: string) {
  await execute(`UPDATE stock_product_mirror SET available_qty = ?, free_qty = ?, product_name = COALESCE(?, product_name), sync_status = 'current', sync_error = NULL, synced_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE product_id = ?`,
    [availableQty, availableQty, productName || null, productId]);
}

export async function markStockProductMirrorSyncFailed(message: string) {
  await execute(`UPDATE stock_product_mirror SET sync_status = 'failed', sync_error = ?, updated_at = CURRENT_TIMESTAMP`, [message.slice(0, 1000)]);
}

export interface CustomerPartnerMirrorEntry {
  partnerId: number;
  name: string;
  email: string | null;
  phone: string | null;
  ref: string | null;
  active: boolean;
  syncedAt: string | null;
}

export async function getCustomerPartnerMirror(limit = 1000): Promise<CustomerPartnerMirrorEntry[]> {
  const rows = await queryAll<any>(`SELECT partner_id, name, email, phone, ref, active, synced_at
    FROM customer_partner_mirror WHERE active = 1 AND name != 'URBAN VIBE 2' AND partner_id != 350 ORDER BY name ASC LIMIT ?`, [limit]);
  return rows.map((row) => ({
    partnerId: Number(row.partner_id),
    name: String(row.name || ''),
    email: row.email ? String(row.email) : null,
    phone: row.phone ? String(row.phone) : null,
    ref: row.ref ? String(row.ref) : null,
    active: Boolean(row.active),
    syncedAt: formatDbDateString(row.synced_at),
  }));
}

export async function searchCustomerPartnerMirror(searchTerm: string, limit = 50): Promise<CustomerPartnerMirrorEntry[]> {
  const trimmed = String(searchTerm || '').trim();
  if (!trimmed) {
    return getCustomerPartnerMirror(limit);
  }
  const pattern = `%${trimmed}%`;
  const rows = await queryAll<any>(`SELECT partner_id, name, email, phone, ref, active, synced_at
    FROM customer_partner_mirror
    WHERE active = 1 AND name != 'URBAN VIBE 2' AND partner_id != 350 AND (name LIKE ? OR phone LIKE ? OR ref LIKE ? OR email LIKE ?)
    ORDER BY
      CASE
        WHEN name LIKE ? THEN 1
        WHEN name LIKE ? THEN 2
        ELSE 3
      END,
      name ASC
    LIMIT ?`, [pattern, pattern, pattern, pattern, `${trimmed}%`, pattern, limit]);
  return rows.map((row) => ({
    partnerId: Number(row.partner_id),
    name: String(row.name || ''),
    email: row.email ? String(row.email) : null,
    phone: row.phone ? String(row.phone) : null,
    ref: row.ref ? String(row.ref) : null,
    active: Boolean(row.active),
    syncedAt: formatDbDateString(row.synced_at),
  }));
}

export async function upsertCustomerPartnerMirror(entries: Array<{
  partnerId: number;
  name: string;
  email?: string | null;
  phone?: string | null;
  ref?: string | null;
  active?: boolean | null;
  syncedAt?: string | null;
}>) {
  const filtered = entries.filter((e) => e && e.partnerId !== 350 && String(e.name || '').trim().toUpperCase() !== 'URBAN VIBE 2');
  if (!filtered.length) return;
  for (const entry of filtered) {
    const activeVal = entry.active === false ? 0 : 1;
    const params = [entry.partnerId, entry.name, entry.email || null, entry.phone || null, entry.ref || null, activeVal, entry.syncedAt || null];
    if (getDatabaseDialect() === 'mysql') {
      await execute(`INSERT INTO customer_partner_mirror (partner_id, name, email, phone, ref, active, synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE name=VALUES(name), email=VALUES(email), phone=VALUES(phone), ref=VALUES(ref), active=VALUES(active), synced_at=VALUES(synced_at)`, params);
    } else {
      await execute(`INSERT INTO customer_partner_mirror (partner_id, name, email, phone, ref, active, synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(partner_id) DO UPDATE SET name=excluded.name, email=excluded.email, phone=excluded.phone, ref=excluded.ref, active=excluded.active, synced_at=excluded.synced_at, updated_at=CURRENT_TIMESTAMP`, params);
    }
  }
}

export async function getCustomerPartnerMirrorCount(): Promise<number> {
  const row = await queryOne<{ count: number }>(`SELECT COUNT(*) as count FROM customer_partner_mirror WHERE active = 1`);
  return Number(row?.count || 0);
}

export async function getCustomerPartnerMirrorLastSyncedAt(): Promise<string | null> {
  const row = await queryOne<{ synced_at: string | null }>(`SELECT MAX(synced_at) as synced_at FROM customer_partner_mirror`);
  return formatDbDateString(row?.synced_at);
}

export interface StaffOnboardingApplicationEntry {
  id: string;
  fullName: string;
  personalEmail: string;
  mobilePhone: string;
  payload: Record<string, string>;
  odooApplicantId: number | null;
  odooEmployeeId: number | null;
  status: 'syncing' | 'pending' | 'sync_failed' | 'approving' | 'approved' | 'approval_failed';
  errorMessage: string | null;
  submittedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
}

function mapStaffOnboardingApplication(row: any): StaffOnboardingApplicationEntry {
  return {
    id: String(row.id), fullName: String(row.full_name), personalEmail: String(row.personal_email),
    mobilePhone: String(row.mobile_phone), payload: safeJsonParse(row.payload_json, {}),
    odooApplicantId: row.odoo_applicant_id == null ? null : Number(row.odoo_applicant_id),
    odooEmployeeId: row.odoo_employee_id == null ? null : Number(row.odoo_employee_id),
    status: row.status, errorMessage: row.error_message ? String(row.error_message) : null,
    submittedAt: row.submitted_at instanceof Date ? row.submitted_at.toISOString() : String(row.submitted_at),
    reviewedAt: row.reviewed_at instanceof Date ? row.reviewed_at.toISOString() : row.reviewed_at ? String(row.reviewed_at) : null,
    reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
  };
}

export async function createStaffOnboardingApplication(input: { id: string; payload: Record<string, string> }) {
  await execute(`INSERT INTO staff_onboarding_applications (id, full_name, personal_email, mobile_phone, payload_json, status)
    VALUES (?, ?, ?, ?, ?, 'syncing')`, [input.id, input.payload.fullName, input.payload.personalEmail, input.payload.mobilePhone, JSON.stringify(input.payload)]);
}

export async function updateStaffOnboardingSync(id: string, odooApplicantId: number | null, errorMessage?: string | null) {
  const normalizedApplicantId = Number(odooApplicantId);
  const validApplicantId = Number.isSafeInteger(normalizedApplicantId) && normalizedApplicantId > 0 ? normalizedApplicantId : null;
  await execute(`UPDATE staff_onboarding_applications SET odoo_applicant_id = ?, status = ?, error_message = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [validApplicantId, validApplicantId ? 'pending' : 'sync_failed', errorMessage || null, id]);
}

export async function importStaffOnboardingApplication(input: { id: string; payload: Record<string, string>; odooApplicantId: number }) {
  const params = [input.id, input.payload.fullName, input.payload.personalEmail, input.payload.mobilePhone, JSON.stringify(input.payload), input.odooApplicantId];
  if (getDatabaseDialect() === 'mysql') {
    await execute(`INSERT INTO staff_onboarding_applications (id, full_name, personal_email, mobile_phone, payload_json, odoo_applicant_id, status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending') ON DUPLICATE KEY UPDATE full_name=VALUES(full_name), personal_email=VALUES(personal_email), mobile_phone=VALUES(mobile_phone), payload_json=VALUES(payload_json), updated_at=CURRENT_TIMESTAMP`, params);
  } else {
    await execute(`INSERT INTO staff_onboarding_applications (id, full_name, personal_email, mobile_phone, payload_json, odoo_applicant_id, status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending') ON CONFLICT(odoo_applicant_id) DO UPDATE SET full_name=excluded.full_name, personal_email=excluded.personal_email, mobile_phone=excluded.mobile_phone, payload_json=excluded.payload_json, updated_at=CURRENT_TIMESTAMP`, params);
  }
}

export async function getStaffOnboardingApplications() {
  const rows = await queryAll<any>(`SELECT * FROM staff_onboarding_applications
    ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approval_failed' THEN 1 WHEN 'sync_failed' THEN 2 WHEN 'approving' THEN 3 ELSE 4 END, submitted_at DESC`);
  return rows.map(mapStaffOnboardingApplication);
}

export async function getStaffOnboardingApplication(id: string) {
  const row = await queryOne<any>('SELECT * FROM staff_onboarding_applications WHERE id = ?', [id]);
  return row ? mapStaffOnboardingApplication(row) : null;
}

export async function beginStaffOnboardingApproval(id: string) {
  const result = await execute(`UPDATE staff_onboarding_applications SET status = 'approving', error_message = NULL, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status IN ('pending', 'approval_failed')`, [id]);
  return result.affectedRows > 0;
}

export async function finishStaffOnboardingApproval(id: string, input: { employeeId?: number; reviewedBy: string; errorMessage?: string }) {
  await execute(`UPDATE staff_onboarding_applications SET status = ?, odoo_employee_id = COALESCE(?, odoo_employee_id), error_message = ?, reviewed_at = ?, reviewed_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [input.employeeId ? 'approved' : 'approval_failed', input.employeeId || null, input.errorMessage || null, appDateTime(), input.reviewedBy, id]);
}

export async function createBoardIntakeQueueEntry(input: {
  id: string; productId: number; productName: string; partnerId: number; customerName: string;
  quantity: number; actorName: string; actorEmail?: string; vehicleRegistration?: string; arrivalDate?: string; arrivalTime?: string; gate?: string;
  isPurchase?: boolean | number; purchaseOrderReference?: string; noBackorder?: boolean | number;
}) {
  const now = appDateTime();
  const arrivalDate = input.arrivalDate || now.slice(0, 10);
  const isPurchase = input.isPurchase ? 1 : 0;
  const purchaseOrderReference = input.purchaseOrderReference || null;
  const noBackorder = input.noBackorder ? 1 : 0;
  await execute(`INSERT INTO board_intake_queue (id, product_id, product_name, partner_id, customer_name, quantity, actor_name, actor_email, vehicle_registration, arrival_date, arrival_time, gate, is_purchase, purchase_order_reference, no_backorder, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`, [input.id, input.productId, input.productName, input.partnerId, input.customerName, input.quantity, input.actorName, input.actorEmail || null, input.vehicleRegistration || null, arrivalDate, input.arrivalTime || null, input.gate || null, isPurchase, purchaseOrderReference, noBackorder, now, now]);
}

export async function updateBoardIntakeQueueEntry(id: string, input: {
  status: 'processing' | 'synced' | 'failed';
  stockQuantity?: number;
  errorMessage?: string;
  isPurchase?: boolean | number;
  purchaseOrderReference?: string | null;
}) {
  const retryDelayMinutes = input.status === 'failed' ? 1 : 0;
  const sets: string[] = [
    'status = ?',
    'odoo_stock_quantity = COALESCE(?, odoo_stock_quantity)',
    'error_message = ?',
    "synced_at = CASE WHEN ? = 'synced' THEN CURRENT_TIMESTAMP ELSE synced_at END",
    `next_retry_at = CASE WHEN ? = 'failed' THEN ${getDatabaseDialect() === 'mysql' ? 'DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ? MINUTE)' : "datetime(CURRENT_TIMESTAMP, '+' || ? || ' minutes')"} ELSE NULL END`,
    'updated_at = CURRENT_TIMESTAMP',
  ];
  const params: Array<string | number | boolean | null> = [
    input.status,
    input.stockQuantity ?? null,
    input.errorMessage || null,
    input.status,
    input.status,
    retryDelayMinutes,
  ];

  if (input.isPurchase !== undefined) {
    sets.push('is_purchase = ?');
    params.push(input.isPurchase ? 1 : 0);
  }
  if (input.purchaseOrderReference !== undefined) {
    sets.push('purchase_order_reference = ?');
    params.push(input.purchaseOrderReference || null);
  }

  params.push(id);
  await execute(`UPDATE board_intake_queue SET ${sets.join(', ')} WHERE id = ?`, params);
}

export async function matchBoardIntakeQueueEntryClient(input: {
  id: string;
  partnerId: number;
  customerName: string;
  matchedBy: string;
}) {
  await execute(`ALTER TABLE board_intake_queue ADD COLUMN matched_at VARCHAR(50) NULL`).catch(() => {});
  await execute(`ALTER TABLE board_intake_queue ADD COLUMN matched_by VARCHAR(255) NULL`).catch(() => {});
  
  const now = appDateTime();
  await execute(
    `UPDATE board_intake_queue
     SET partner_id = ?, customer_name = ?, matched_by = ?, matched_at = ?,
         status = CASE WHEN status = 'synced' THEN 'synced' ELSE 'pending' END,
         retry_count = CASE WHEN status = 'synced' THEN retry_count ELSE 0 END,
         next_retry_at = NULL,
         error_message = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [input.partnerId, input.customerName, input.matchedBy, now, input.id]
  );
}

function buildBoardIntakeDateCondition(filterDate?: string | null): { whereClause: string; filterParams: any[] } {
  if (!filterDate || filterDate === 'all') {
    return { whereClause: '', filterParams: [] };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(filterDate)) {
    const start = `${filterDate} 00:00:00`;
    const end = `${filterDate} 23:59:59`;
    return {
      whereClause: 'WHERE (arrival_date = ? OR (created_at >= ? AND created_at <= ?))',
      filterParams: [filterDate, start, end],
    };
  }
  return {
    whereClause: 'WHERE (arrival_date = ? OR substr(created_at, 1, 10) = ?)',
    filterParams: [filterDate, filterDate],
  };
}

export async function getRecentBoardIntakeQueueEntries(limit = 12, offset = 0, filterDate?: string | null, search?: string | null) {
  const { whereClause: dateWhere, filterParams: dateParams } = buildBoardIntakeDateCondition(filterDate);
  const conditions: string[] = [];
  const filterParams: any[] = [...dateParams];

  if (dateWhere) {
    conditions.push(dateWhere.replace(/^WHERE\s+/i, ''));
  }

  if (search && search.trim()) {
    const term = `%${search.trim()}%`;
    conditions.push('(customer_name LIKE ? OR product_name LIKE ? OR vehicle_registration LIKE ? OR purchase_order_reference LIKE ? OR actor_name LIKE ?)');
    filterParams.push(term, term, term, term, term);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const query = `SELECT id, product_id, product_name, partner_id, customer_name, quantity, vehicle_registration, arrival_date, arrival_time, gate, is_purchase, purchase_order_reference, no_backorder, status, error_message, retry_count, last_attempt_at, next_retry_at, created_at, synced_at, reverted_at, reverted_by, matched_at, matched_by, actor_name, actor_email
    FROM board_intake_queue 
    ${whereClause}
    ORDER BY 
      CASE WHEN status IN ('pending', 'processing') THEN 0 ELSE 1 END ASC,
      created_at DESC 
    LIMIT ? OFFSET ?`;
  try {
    return await queryAll<any>(query, [...filterParams, Math.max(1, Math.min(50, limit)), Math.max(0, offset)]);
  } catch (_error) {
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN vehicle_registration VARCHAR(100) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN arrival_date VARCHAR(50) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN arrival_time VARCHAR(50) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN gate VARCHAR(50) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN is_purchase INTEGER DEFAULT 0`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN purchase_order_reference VARCHAR(100) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN no_backorder INTEGER NOT NULL DEFAULT 0`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN matched_at VARCHAR(50) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN matched_by VARCHAR(255) NULL`).catch(() => {});
    return queryAll<any>(query, [...filterParams, Math.max(1, Math.min(50, limit)), Math.max(0, offset)]);
  }
}

export async function countBoardIntakeQueueEntries(filterDate?: string | null, search?: string | null): Promise<number> {
  const { whereClause: dateWhere, filterParams: dateParams } = buildBoardIntakeDateCondition(filterDate);
  const conditions: string[] = [];
  const filterParams: any[] = [...dateParams];

  if (dateWhere) {
    conditions.push(dateWhere.replace(/^WHERE\s+/i, ''));
  }

  if (search && search.trim()) {
    const term = `%${search.trim()}%`;
    conditions.push('(customer_name LIKE ? OR product_name LIKE ? OR vehicle_registration LIKE ? OR purchase_order_reference LIKE ? OR actor_name LIKE ?)');
    filterParams.push(term, term, term, term, term);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  try {
    const row = await queryOne<{ total: number }>(`SELECT COUNT(*) as total FROM board_intake_queue ${whereClause}`, filterParams);
    return Number(row?.total || 0);
  } catch {
    return 0;
  }
}

export interface ContinuousBoardIntakeEntry {
  [key: string]: unknown;
  id: string;
  product_id?: number | null;
  product_name: string;
  partner_id?: number | null;
  customer_name: string;
  quantity: number;
  vehicle_registration?: string | null;
  arrival_date?: string | null;
  arrival_time?: string | null;
  gate?: string | null;
  is_purchase?: number | boolean;
  purchase_order_reference?: string | null;
  no_backorder?: number | boolean;
  status: string;
  error_message?: string | null;
  retry_count?: number;
  last_attempt_at?: string | null;
  next_retry_at?: string | null;
  created_at: string;
  synced_at?: string | null;
  reverted_at?: string | null;
  reverted_by?: string | null;
  matched_at?: string | null;
  matched_by?: string | null;
  actor_name?: string | null;
  actor_email?: string | null;
  effective_date: string;
}

export async function getContinuousBoardIntakeLogs(options?: {
  limit?: number;
  offset?: number;
  search?: string;
  startDate?: string;
  endDate?: string;
}): Promise<ContinuousBoardIntakeEntry[]> {
  const limit = Math.max(1, Math.min(1000, Number(options?.limit || 500)));
  const offset = Math.max(0, Number(options?.offset || 0));

  const conditions: string[] = [];
  const params: any[] = [];

  if (options?.search && options.search.trim()) {
    const term = `%${options.search.trim()}%`;
    conditions.push('(customer_name LIKE ? OR product_name LIKE ? OR vehicle_registration LIKE ? OR purchase_order_reference LIKE ? OR actor_name LIKE ?)');
    params.push(term, term, term, term, term);
  }

  if (options?.startDate) {
    conditions.push('(arrival_date >= ? OR (created_at >= ?))');
    params.push(options.startDate, `${options.startDate} 00:00:00`);
  }

  if (options?.endDate) {
    conditions.push('(arrival_date <= ? OR (created_at <= ?))');
    params.push(options.endDate, `${options.endDate} 23:59:59`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const query = `SELECT id, product_id, product_name, partner_id, customer_name, quantity, vehicle_registration, arrival_date, arrival_time, gate, is_purchase, purchase_order_reference, no_backorder, status, error_message, retry_count, last_attempt_at, next_retry_at, created_at, synced_at, reverted_at, reverted_by, matched_at, matched_by, actor_name, actor_email,
      CASE 
        WHEN arrival_date IS NOT NULL AND arrival_date != '' THEN arrival_date 
        ELSE SUBSTR(created_at, 1, 10) 
      END AS effective_date
    FROM board_intake_queue
    ${whereClause}
    ORDER BY 
      CASE 
        WHEN arrival_date IS NOT NULL AND arrival_date != '' THEN arrival_date 
        ELSE SUBSTR(created_at, 1, 10) 
      END DESC,
      created_at DESC
    LIMIT ? OFFSET ?`;

  try {
    return await queryAll<ContinuousBoardIntakeEntry>(query, [...params, limit, offset]);
  } catch (_err) {
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN vehicle_registration VARCHAR(100) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN arrival_date VARCHAR(50) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN arrival_time VARCHAR(50) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN gate VARCHAR(50) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN is_purchase INTEGER DEFAULT 0`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN purchase_order_reference VARCHAR(100) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN matched_at VARCHAR(50) NULL`).catch(() => {});
    await execute(`ALTER TABLE board_intake_queue ADD COLUMN matched_by VARCHAR(255) NULL`).catch(() => {});
    return queryAll<ContinuousBoardIntakeEntry>(query, [...params, limit, offset]).catch(() => []);
  }
}

export async function getBoardIntakeQueueDateCounts(todayDate: string, yesterdayDate: string, selectedDate?: string): Promise<{
  todayLogsCount: number;
  yesterdayLogsCount: number;
  selectedDateLogsCount: number;
}> {
  const todayStart = `${todayDate} 00:00:00`;
  const todayEnd = `${todayDate} 23:59:59`;
  const yestStart = `${yesterdayDate} 00:00:00`;
  const yestEnd = `${yesterdayDate} 23:59:59`;

  try {
    const row = await queryOne<any>(`
      SELECT 
        COUNT(CASE WHEN arrival_date = ? OR (created_at >= ? AND created_at <= ?) THEN 1 END) as today_count,
        COUNT(CASE WHEN arrival_date = ? OR (created_at >= ? AND created_at <= ?) THEN 1 END) as yest_count,
        COUNT(*) as all_count
      FROM board_intake_queue
    `, [todayDate, todayStart, todayEnd, yesterdayDate, yestStart, yestEnd]);

    const todayLogsCount = Number(row?.today_count || 0);
    const yesterdayLogsCount = Number(row?.yest_count || 0);
    const allCount = Number(row?.all_count || 0);

    let selectedDateLogsCount = todayLogsCount;
    if (selectedDate === 'all') {
      selectedDateLogsCount = allCount;
    } else if (selectedDate === yesterdayDate) {
      selectedDateLogsCount = yesterdayLogsCount;
    } else if (selectedDate && selectedDate !== todayDate) {
      selectedDateLogsCount = await countBoardIntakeQueueEntries(selectedDate);
    }

    return { todayLogsCount, yesterdayLogsCount, selectedDateLogsCount };
  } catch {
    return { todayLogsCount: 0, yesterdayLogsCount: 0, selectedDateLogsCount: 0 };
  }
}

export interface BoardIntakeQueueEntry {
  [key: string]: unknown;
  id: string;
  product_id: number;
  product_name: string;
  partner_id: number;
  customer_name: string;
  quantity: number;
  actor_name: string;
  actor_email: string | null;
  vehicle_registration: string | null;
  arrival_date: string | null;
  arrival_time: string | null;
  gate: string | null;
  is_purchase?: boolean | number | null;
  purchase_order_reference?: string | null;
  no_backorder?: boolean | number | null;
  status: 'pending' | 'processing' | 'synced' | 'failed' | 'reverting' | 'reverted';
  odoo_stock_quantity: number | null;
  reverted_at: string | null;
  reverted_by: string | null;
  matched_at?: string | null;
  matched_by?: string | null;
  created_at?: string | null;
  synced_at?: string | null;
  retry_count: number;
  error_message: string | null;
}

export async function getBoardIntakeQueueEntry(id: string) {
  return queryOne<BoardIntakeQueueEntry>('SELECT * FROM board_intake_queue WHERE id = ?', [id]);
}

export async function findActiveBoardIntakeLogsByPartnerOrProduct(partnerId: number, productId?: number | null) {
  if (productId) {
    return queryAll<BoardIntakeQueueEntry>(`SELECT * FROM board_intake_queue
      WHERE partner_id = ? AND product_id = ? AND status IN ('pending', 'processing', 'synced') AND reverted_at IS NULL
      ORDER BY created_at DESC LIMIT 10`, [partnerId, productId]);
  }
  return queryAll<BoardIntakeQueueEntry>(`SELECT * FROM board_intake_queue
    WHERE partner_id = ? AND status IN ('pending', 'processing', 'synced') AND reverted_at IS NULL
    ORDER BY created_at DESC LIMIT 10`, [partnerId]);
}

export async function claimBoardIntakeRevert(id: string) {
  const result = await execute(`UPDATE board_intake_queue
    SET status = 'reverting', updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'synced' AND reverted_at IS NULL`, [id]);
  return result.affectedRows > 0;
}

export async function finishBoardIntakeRevert(id: string, revertedBy: string, stockQuantity: number) {
  const entry = await getBoardIntakeQueueEntry(id);
  await execute(`UPDATE board_intake_queue
    SET status = 'reverted', odoo_stock_quantity = ?, reverted_at = CURRENT_TIMESTAMP, reverted_by = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'reverting'`, [stockQuantity, revertedBy, id]);
  if (entry) {
    await unmarkPendingShopFloorProcessesLoaded({
      partnerId: Number(entry.partner_id || 0),
      productId: Number(entry.product_id || 0),
      customerName: entry.customer_name,
      productName: entry.product_name,
      quantity: Number(entry.quantity || 0),
    }).catch(() => []);
  }
}

export async function finishBoardIntakePartialRevert(
  id: string,
  remainingQuantity: number,
  stockQuantity: number,
) {
  await execute(`UPDATE board_intake_queue
    SET status = 'synced', quantity = ?, odoo_stock_quantity = ?, error_message = NULL, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'reverting'`, [remainingQuantity, stockQuantity, id]);
}

export async function releaseBoardIntakeRevert(id: string, errorMessage: string) {
  await execute(`UPDATE board_intake_queue
    SET status = 'synced', error_message = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'reverting'`, [errorMessage, id]);
}

export async function claimBoardIntakeQueueEntry(id: string) {
  const result = await execute(`UPDATE board_intake_queue
    SET status = 'processing', retry_count = retry_count + 1, last_attempt_at = CURRENT_TIMESTAMP,
        next_retry_at = NULL, error_message = NULL, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status IN ('pending', 'failed')`, [id]);
  return result.affectedRows > 0;
}

export async function getDueBoardIntakeQueueEntries(limit = 15) {
  return queryAll<BoardIntakeQueueEntry>(`SELECT * FROM board_intake_queue
    WHERE ((status = 'pending')
       OR (status = 'failed' AND retry_count < 20 AND (next_retry_at IS NULL OR next_retry_at <= CURRENT_TIMESTAMP))
       OR (status = 'processing' AND updated_at < ${getDatabaseDialect() === 'mysql' ? 'DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 2 MINUTE)' : "datetime(CURRENT_TIMESTAMP, '-2 minutes')"}))
      AND partner_id > 0
      AND customer_name != 'Pending Client Matching'
    ORDER BY 
      CASE WHEN status = 'pending' THEN 0 WHEN status = 'processing' THEN 1 ELSE 2 END ASC,
      created_at ASC
    LIMIT ?`, [Math.max(1, Math.min(25, limit))]);
}

export async function releaseStaleBoardIntakeQueueEntry(id: string) {
  await execute(`UPDATE board_intake_queue SET status = 'failed', next_retry_at = CURRENT_TIMESTAMP,
    error_message = COALESCE(error_message, 'Previous synchronization attempt was interrupted.'), updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'processing'`, [id]);
}

export async function getBoardIntakeLoggingReport(startDate: string, endDate: string, reportingStartDate?: string) {
  const effectiveStartDate = clampShopFloorReportingDate(startDate, reportingStartDate);
  const effectiveEndDate = clampShopFloorReportingDate(endDate, reportingStartDate);
  const rows = await queryAll<{
    actor_name: string | null;
    actor_email: string | null;
    quantity: number;
    status: string;
    reverted_at: string | null;
    created_at: string;
  }>(`SELECT actor_name, actor_email, quantity, status, reverted_at, created_at
      FROM board_intake_queue
      WHERE created_at >= ? AND created_at <= ?
      ORDER BY created_at ASC`, [`${effectiveStartDate} 00:00:00`, `${effectiveEndDate} 23:59:59`]);

  const byOperator = new Map<string, {
    name: string;
    email: string;
    records: number;
    boards: number;
    synced: number;
    failed: number;
    reverted: number;
    pending: number;
    lastLoggedAt: string;
  }>();
  rows.forEach((row) => {
    const email = String(row.actor_email || '').trim().toLowerCase();
    const name = String(row.actor_name || email || 'Unknown operator').trim();
    if (isExcludedFromBoardLogs({ name, email })) return;
    const key = email || name.toLowerCase();
    const item = byOperator.get(key) || { name, email, records: 0, boards: 0, synced: 0, failed: 0, reverted: 0, pending: 0, lastLoggedAt: row.created_at };
    item.records += 1;
    const isReverted = Boolean(row.reverted_at || row.status === 'reverted' || row.status === 'reverting');
    if (isReverted) {
      item.reverted += 1;
    } else {
      item.boards += Number(row.quantity || 0);
      if (row.status === 'synced') item.synced += 1;
      else if (row.status === 'failed') item.failed += 1;
      else item.pending += 1;
    }
    item.lastLoggedAt = row.created_at;
    byOperator.set(key, item);
  });
  return [...byOperator.values()].sort((a, b) => b.records - a.records || a.name.localeCompare(b.name));
}

export async function getRecentBoardIntakeForAudit(limit = 500): Promise<BoardIntakeQueueEntry[]> {
  return queryAll<BoardIntakeQueueEntry>(
    `SELECT id, product_id, product_name, partner_id, customer_name, quantity, status, created_at
     FROM board_intake_queue
     WHERE status IN ('pending', 'processing', 'synced')
     ORDER BY created_at DESC
     LIMIT ?`,
    [Math.max(1, limit)],
  );
}

export async function getBoardIntakesForDailyReport(targetDate: string): Promise<BoardIntakeQueueEntry[]> {
  const dayStart = `${targetDate} 00:00:00`;
  const dayEnd = `${targetDate} 23:59:59`;
  return queryAll<BoardIntakeQueueEntry>(
    `SELECT id, product_id, product_name, partner_id, customer_name, quantity,
            vehicle_registration, arrival_date, arrival_time, gate,
            is_purchase, purchase_order_reference, status, created_at,
            matched_at, matched_by, actor_name, actor_email
     FROM board_intake_queue
     WHERE (arrival_date = ? OR (arrival_date IS NULL AND created_at >= ? AND created_at <= ?))
       AND reverted_at IS NULL
       AND status != 'reverted'
     ORDER BY created_at ASC`,
    [targetDate, dayStart, dayEnd]
  );
}

export async function getActiveBoardIntakesInRange(
  startDate: string,
  endDate: string,
): Promise<BoardIntakeQueueEntry[]> {
  const rangeStart = `${startDate} 00:00:00`;
  const rangeEnd = `${endDate} 23:59:59`;
  return queryAll<BoardIntakeQueueEntry>(
    `SELECT id, product_id, product_name, partner_id, customer_name, quantity,
            vehicle_registration, arrival_date, arrival_time, gate,
            is_purchase, purchase_order_reference, status, created_at, synced_at,
            actor_name, actor_email
     FROM board_intake_queue
     WHERE created_at >= ? AND created_at <= ?
       AND reverted_at IS NULL
       AND status != 'reverted'
     ORDER BY created_at ASC`,
    [rangeStart, rangeEnd],
  );
}

// ─── Shop Floor: Incidents & Assigned Items ──────────────────────────

function ensureShopFloorTables() {
  const dialect = getDatabaseDialect();
  const createIncidentsTable = `CREATE TABLE IF NOT EXISTS shop_floor_incidents (
      id VARCHAR(36) PRIMARY KEY,
      machine_name VARCHAR(120) NOT NULL,
      description TEXT,
      reported_by VARCHAR(200),
      reported_at VARCHAR(30) NOT NULL,
      status VARCHAR(20) DEFAULT 'open',
      resolved_at VARCHAR(30)
    )`;
  const createAssignedItemsTable = `CREATE TABLE IF NOT EXISTS shop_floor_assigned_items (
      id VARCHAR(36) PRIMARY KEY,
      employee_email VARCHAR(200) NOT NULL,
      item_name VARCHAR(200) NOT NULL,
      assigned_date VARCHAR(30) NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      notes TEXT
    )`;

  execute(createIncidentsTable).catch(() => {});
  execute(createAssignedItemsTable).catch(() => {});
  execute(`ALTER TABLE board_intake_queue ADD COLUMN vehicle_registration VARCHAR(100) NULL`).catch(() => {});
  execute(`ALTER TABLE board_intake_queue ADD COLUMN arrival_date VARCHAR(50) NULL`).catch(() => {});
  execute(`ALTER TABLE board_intake_queue ADD COLUMN arrival_time VARCHAR(50) NULL`).catch(() => {});
  execute(`ALTER TABLE board_intake_queue ADD COLUMN gate VARCHAR(50) NULL`).catch(() => {});
  execute(`ALTER TABLE board_intake_queue ADD COLUMN no_backorder INTEGER NOT NULL DEFAULT 0`).catch(() => {});
  execute(`ALTER TABLE shop_floor_pending_processes ADD COLUMN no_backorder_closed INTEGER NOT NULL DEFAULT 0`).catch(() => {});

  if (dialect === 'mysql') {
    execute(`ALTER TABLE shop_floor_assigned_items ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1`).catch(() => {});
  } else {
    execute(`ALTER TABLE shop_floor_assigned_items ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1`).catch(() => {});
  }
}
ensureShopFloorTables();

export interface ShopFloorIncident {
  id: string;
  machineName: string;
  description: string | null;
  reportedBy: string | null;
  reportedAt: string;
  status: 'open' | 'resolved';
  resolvedAt: string | null;
}

export interface ShopFloorAssignedItem {
  id: string;
  employeeEmail: string;
  itemName: string;
  assignedDate: string;
  quantity: number;
  notes: string | null;
}

export async function getShopFloorIncidents(limit = 50): Promise<ShopFloorIncident[]> {
  const rows = await queryAll<{
    id: string; machine_name: string; description: string | null;
    reported_by: string | null; reported_at: string;
    status: string; resolved_at: string | null;
  }>('SELECT * FROM shop_floor_incidents ORDER BY reported_at DESC LIMIT ?', [limit]);

  return rows.map(r => ({
    id: r.id, machineName: r.machine_name, description: r.description,
    reportedBy: r.reported_by, reportedAt: r.reported_at,
    status: (r.status === 'resolved' ? 'resolved' : 'open') as 'open' | 'resolved',
    resolvedAt: r.resolved_at,
  }));
}

export async function createShopFloorIncident(input: {
  machineName: string; description?: string; reportedBy?: string;
}) {
  const id = uuidv4();
  const now = appDateTime();
  await execute(
    `INSERT INTO shop_floor_incidents (id, machine_name, description, reported_by, reported_at, status)
     VALUES (?, ?, ?, ?, ?, 'open')`,
    [id, input.machineName, input.description || null, input.reportedBy || null, now],
  );
  return id;
}

export async function resolveShopFloorIncident(id: string) {
  await execute(
    `UPDATE shop_floor_incidents SET status = 'resolved', resolved_at = ? WHERE id = ?`,
    [appDateTime(), id],
  );
}

export async function getShopFloorAssignedItems(employeeEmail: string | string[]): Promise<ShopFloorAssignedItem[]> {
  const emails = Array.isArray(employeeEmail) ? employeeEmail : [employeeEmail];
  const normalizedEmails = emails.map((email) => String(email || '').trim().toLowerCase()).filter(Boolean);
  if (!normalizedEmails.length) {
    return [];
  }

  const placeholders = normalizedEmails.map(() => '?').join(', ');
  const rows = await queryAll<{
    id: string; employee_email: string; item_name: string;
    assigned_date: string; quantity: number | string | null; notes: string | null;
  }>(`SELECT * FROM shop_floor_assigned_items WHERE LOWER(TRIM(employee_email)) IN (${placeholders}) ORDER BY assigned_date DESC`, normalizedEmails);
  return rows.map(r => ({
    id: r.id, employeeEmail: r.employee_email, itemName: r.item_name,
    assignedDate: r.assigned_date, quantity: Number(r.quantity || 1), notes: r.notes,
  }));
}

export async function assignShopFloorItem(input: {
  employeeEmail: string; itemName: string; assignedDate?: string; quantity?: number; notes?: string;
}) {
  const id = uuidv4();
  const dateStr = input.assignedDate || appDateTime().slice(0, 10);
  const quantity = Number.isFinite(input.quantity as number) && Number(input.quantity) > 0 ? Math.floor(Number(input.quantity)) : 1;
  const email = String(input.employeeEmail || '').trim().toLowerCase();
  await execute(
    `INSERT INTO shop_floor_assigned_items (id, employee_email, item_name, assigned_date, quantity, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, email, input.itemName, dateStr, quantity, input.notes || null],
  );
  return id;
}

const DEFAULT_SHOP_FLOOR_FEATURE_FLAGS: ShopFloorFeatureFlags = {
  'start-finish': true,
  'add-stock': true,
  receipts: true,
  deliveries: true,
  attendance: true,
  maintenance: true,
  payroll: true,
  'table-saw': true,
  'edge-banding': true,
  'panel-rack': true,
  'force-close-overdue': false,
};

let cachedFeatureFlags: { data: ShopFloorFeatureFlags; freshUntil: number } | null = null;

export async function getShopFloorFeatureFlags(): Promise<ShopFloorFeatureFlags> {
  const now = Date.now();
  if (cachedFeatureFlags && cachedFeatureFlags.freshUntil > now) {
    return cachedFeatureFlags.data;
  }
  const rows = await queryAll<{ feature_key: string; enabled: number | boolean }>(
    'SELECT feature_key, enabled FROM shop_floor_feature_flags',
  );
  const flags = { ...DEFAULT_SHOP_FLOOR_FEATURE_FLAGS };
  rows.forEach((row) => {
    if (Object.prototype.hasOwnProperty.call(flags, row.feature_key)) {
      flags[row.feature_key as ShopFloorFeatureKey] = Boolean(row.enabled);
    }
  });
  cachedFeatureFlags = { data: flags, freshUntil: now + 30 * 1000 };
  return flags;
}

export async function saveShopFloorFeatureFlags(flags: ShopFloorFeatureFlags): Promise<void> {
  cachedFeatureFlags = null;
  for (const [featureKey, enabled] of Object.entries(flags)) {
    const existing = await queryOne<{ feature_key: string }>(
      'SELECT feature_key FROM shop_floor_feature_flags WHERE feature_key = ?',
      [featureKey],
    );
    if (existing) {
      await execute('UPDATE shop_floor_feature_flags SET enabled = ?, updated_at = ? WHERE feature_key = ?', [enabled ? 1 : 0, appDateTime(), featureKey]);
    } else {
      await execute('INSERT INTO shop_floor_feature_flags (feature_key, enabled, updated_at) VALUES (?, ?, ?)', [featureKey, enabled ? 1 : 0, appDateTime()]);
    }
  }
}

export async function getShopFloorDashboardSnapshot<T = any>(email: string): Promise<{ data: T; syncedAt: string } | null> {
  const normalized = email.trim().toLowerCase();
  const row = await queryOne<{ payload: string; synced_at: string }>(
    'SELECT payload, synced_at FROM shop_floor_dashboard_snapshots WHERE user_email = ?',
    [normalized],
  );
  if (!row || !row.payload) return null;
  try {
    const data = JSON.parse(row.payload) as T;
    return { data, syncedAt: row.synced_at };
  } catch (_e) {
    return null;
  }
}

export async function saveShopFloorDashboardSnapshot(email: string, data: any): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const payload = JSON.stringify(data);
  const now = appDateTime();
  const dialect = await getDatabaseDialect();

  if (dialect === 'mysql') {
    await execute(
      `
        INSERT INTO shop_floor_dashboard_snapshots (user_email, payload, synced_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          payload = VALUES(payload),
          synced_at = VALUES(synced_at),
          updated_at = VALUES(updated_at)
      `,
      [normalized, payload, now, now],
    );
  } else {
    await execute(
      `
        INSERT INTO shop_floor_dashboard_snapshots (user_email, payload, synced_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_email) DO UPDATE SET
          payload = excluded.payload,
          synced_at = excluded.synced_at,
          updated_at = excluded.updated_at
      `,
      [normalized, payload, now, now],
    );
  }
}

export async function getShopFloorSharedCache<T = any>(cacheKey: string): Promise<{ data: T; syncedAt: string } | null> {
  const row = await queryOne<{ payload: string; synced_at: string }>(
    'SELECT payload, synced_at FROM shop_floor_shared_cache WHERE cache_key = ?',
    [cacheKey],
  );
  if (!row || !row.payload) return null;
  try {
    const data = JSON.parse(row.payload) as T;
    return { data, syncedAt: row.synced_at };
  } catch (_e) {
    return null;
  }
}

export async function saveShopFloorSharedCache(cacheKey: string, data: any): Promise<void> {
  const payload = JSON.stringify(data);
  const now = appDateTime();
  const dialect = await getDatabaseDialect();

  if (dialect === 'mysql') {
    await execute(
      `
        INSERT INTO shop_floor_shared_cache (cache_key, payload, synced_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          payload = VALUES(payload),
          synced_at = VALUES(synced_at),
          updated_at = VALUES(updated_at)
      `,
      [cacheKey, payload, now, now],
    );
  } else {
    await execute(
      `
        INSERT INTO shop_floor_shared_cache (cache_key, payload, synced_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          payload = excluded.payload,
          synced_at = excluded.synced_at,
          updated_at = excluded.updated_at
      `,
      [cacheKey, payload, now, now],
    );
  }
}

export async function deleteShopFloorSharedCache(cacheKey: string): Promise<void> {
  await execute('DELETE FROM shop_floor_shared_cache WHERE cache_key = ?', [cacheKey]);
}

export async function deleteShopFloorSharedCachePrefix(prefix: string): Promise<void> {
  await execute('DELETE FROM shop_floor_shared_cache WHERE cache_key LIKE ?', [`${prefix}%`]);
}

export async function deleteShopFloorDashboardSnapshot(email?: string): Promise<void> {
  if (email) {
    const normalized = email.trim().toLowerCase();
    await execute('DELETE FROM shop_floor_dashboard_snapshots WHERE user_email = ?', [normalized]);
  } else {
    await execute('DELETE FROM shop_floor_dashboard_snapshots', []);
  }
}

let cachedPendingProcesses: { data: PendingShopFloorProcess[]; freshUntil: number } | null = null;

export function invalidatePendingShopFloorProcessesCache() {
  cachedPendingProcesses = null;
}

export async function getPendingShopFloorProcesses(filters?: {
  partnerId?: number;
  processType?: string;
  status?: PendingShopFloorProcessStatus;
}): Promise<PendingShopFloorProcess[]> {
  const isDefaultQuery = !filters?.partnerId && !filters?.processType && (!filters?.status || filters?.status === 'pending');
  const now = Date.now();
  if (isDefaultQuery && cachedPendingProcesses && cachedPendingProcesses.freshUntil > now) {
    return cachedPendingProcesses.data;
  }

  const conditions: string[] = [
    "mo_name NOT LIKE 'VA/%'",
    "partner_name != 'URBAN VIBE 2'",
    "partner_id != 350",
  ];
  const params: any[] = [];

  if (filters?.partnerId) {
    conditions.push('partner_id = ?');
    params.push(filters.partnerId);
  }
  if (filters?.processType) {
    conditions.push('process_type = ?');
    params.push(filters.processType);
  }
  if (filters?.status) {
    conditions.push('status = ?');
    params.push(filters.status);
  } else {
    conditions.push("status = 'pending'");
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await queryAll<PendingShopFloorProcess>(
    `SELECT * FROM shop_floor_pending_processes ${whereClause} ORDER BY created_at DESC`,
    params,
  );
  const result = rows.map((r) => ({
    ...r,
    qty_needed: Number(r.qty_needed || 0),
    qty_reserved: Number(r.qty_reserved || 0),
    qty_missing: Number(r.qty_missing || 0),
    is_mo_closed: Boolean(r.is_mo_closed),
    no_backorder_closed: Boolean(r.no_backorder_closed),
  }));

  if (isDefaultQuery) {
    cachedPendingProcesses = { data: result, freshUntil: now + 15 * 1000 };
  }
  return result;
}

export async function getPendingShopFloorProcessesCount(status: PendingShopFloorProcessStatus = 'pending'): Promise<number> {
  const row = await queryOne<{ count: number }>(
    `SELECT COUNT(*) as count FROM shop_floor_pending_processes 
     WHERE status = ? AND mo_name NOT LIKE 'VA/%' AND partner_name != 'URBAN VIBE 2' AND partner_id != 350`,
    [status],
  );
  return Number(row?.count || 0);
}

export async function upsertPendingShopFloorProcesses(
  records: PendingShopFloorProcess[],
): Promise<void> {
  if (!records.length) return;
  invalidatePendingShopFloorProcessesCache();
  const now = appDateTime();

  for (const rec of records) {
    const existing = await queryOne<{
      id: string;
      status: string;
      qty_missing: number;
      qty_reserved?: number;
      qty_needed?: number;
      loaded_at?: string | null;
      loaded_by?: string | null;
      partner_id?: number;
      partner_name?: string;
      no_backorder_closed?: number | boolean | null;
    }>(
      'SELECT id, status, qty_missing, qty_reserved, qty_needed, loaded_at, loaded_by, partner_id, partner_name, no_backorder_closed FROM shop_floor_pending_processes WHERE mo_id = ? AND product_id = ?',
      [rec.mo_id, rec.product_id],
    );

    if (existing) {
      const qtyChanged = Math.abs(Number(rec.qty_needed || 0) - Number(existing.qty_needed || 0)) > 0.001;
      const qtyIncreased = Number(rec.qty_needed || 0) > Number(existing.qty_needed || 0) + 0.001;
      const isClosedNoBackorder = Boolean(existing.no_backorder_closed) && !qtyIncreased;

      // Only protect 'loaded' status if an operator actively logged boards very recently (within 2 minutes) AND quantity hasn't changed
      const recentlyLoaded = Boolean(
        !qtyChanged &&
        (existing.status === 'loaded' || existing.status === 'synced') &&
        (existing as any).loaded_at &&
        (Date.now() - new Date((existing as any).loaded_at).getTime() < 2 * 60 * 1000)
      );

      if (recentlyLoaded && !isClosedNoBackorder) {
        continue;
      }

      const nextStatus = isClosedNoBackorder
        ? 'loaded'
        : (rec.qty_missing > 0
          ? 'pending'
          : (recentlyLoaded ? existing.status : (rec.status || 'loaded')));

      const isNewlyLoaded = nextStatus === 'loaded' && existing.status !== 'loaded';
      const effectiveLoadedAt = isClosedNoBackorder
        ? (existing.loaded_at || rec.loaded_at || now)
        : (isNewlyLoaded ? (rec.loaded_at || now) : (existing.loaded_at || null));
      const effectiveLoadedBy = isClosedNoBackorder
        ? (existing.loaded_by || rec.loaded_by || 'No Backorder')
        : (isNewlyLoaded ? (rec.loaded_by || 'Automated Sync') : (existing.loaded_by || null));
      const effectiveQtyMissing = isClosedNoBackorder ? 0 : rec.qty_missing;
      const effectiveQtyReserved = isClosedNoBackorder
        ? Math.max(Number(existing.qty_reserved || 0), Number(rec.qty_reserved || 0))
        : rec.qty_reserved;
      const effectiveNoBackorderClosed = isClosedNoBackorder
        ? 1
        : (qtyIncreased ? 0 : (existing.no_backorder_closed ? 1 : 0));

      // Never overwrite an existing known partner name with 'Unknown Customer' or empty
      const effectivePartnerName = (rec.partner_name && rec.partner_name !== 'Unknown Customer')
        ? rec.partner_name
        : (existing.partner_name && existing.partner_name !== 'Unknown Customer' ? existing.partner_name : rec.partner_name);
      const effectivePartnerId = rec.partner_id || existing.partner_id || 0;

      await execute(
        `UPDATE shop_floor_pending_processes
         SET mo_name = ?, origin = ?, partner_id = ?, partner_name = ?,
             product_name = ?, qty_needed = ?, qty_reserved = ?, qty_missing = ?,
             status = ?, no_backorder_closed = ?, loaded_at = ?, loaded_by = ?, is_mo_closed = ?,
             last_synced_at = ?, updated_at = ?
         WHERE id = ?`,
        [
          rec.mo_name,
          rec.origin || null,
          effectivePartnerId,
          effectivePartnerName,
          rec.product_name,
          rec.qty_needed,
          effectiveQtyReserved,
          effectiveQtyMissing,
          nextStatus,
          effectiveNoBackorderClosed,
          effectiveLoadedAt,
          effectiveLoadedBy,
          rec.is_mo_closed ? 1 : 0,
          now,
          now,
          existing.id,
        ],
      );
    } else {
      const id = rec.id || uuidv4();
      await execute(
        `INSERT INTO shop_floor_pending_processes (
           id, process_type, mo_id, mo_name, origin, partner_id, partner_name,
           product_id, product_name, qty_needed, qty_reserved, qty_missing,
           status, no_backorder_closed, loaded_at, loaded_by, is_mo_closed, last_synced_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          rec.process_type || 'board_intake',
          rec.mo_id,
          rec.mo_name,
          rec.origin || null,
          rec.partner_id,
          rec.partner_name,
          rec.product_id,
          rec.product_name,
          rec.qty_needed,
          rec.qty_reserved,
          rec.qty_missing,
          rec.status || 'pending',
          rec.no_backorder_closed ? 1 : 0,
          rec.loaded_at || null,
          rec.loaded_by || null,
          rec.is_mo_closed ? 1 : 0,
          now,
          now,
          now,
        ],
      );
    }
  }
}

export async function markPendingShopFloorProcessesLoaded(filters: {
  partnerId: number;
  productId: number;
  loadedBy: string;
  quantity: number;
  customerName?: string;
  productName?: string;
  moId?: number;
  moName?: string;
  noBackorder?: boolean;
}): Promise<PendingShopFloorProcess[]> {
  invalidatePendingShopFloorProcessesCache();
  let pendingRows: PendingShopFloorProcess[] = [];

  if (filters.moId) {
    pendingRows = await queryAll<PendingShopFloorProcess>(
      `SELECT * FROM shop_floor_pending_processes
       WHERE mo_id = ? AND product_id = ? AND status = 'pending' AND qty_missing > 0
       ORDER BY created_at ASC`,
      [filters.moId, filters.productId],
    );
  }

  if (!pendingRows.length && filters.partnerId && filters.productId) {
    pendingRows = await queryAll<PendingShopFloorProcess>(
      `SELECT * FROM shop_floor_pending_processes
       WHERE partner_id = ? AND product_id = ? AND status = 'pending' AND qty_missing > 0
       ORDER BY created_at ASC`,
      [filters.partnerId, filters.productId],
    );
  }

  // If no rows matched by exact IDs, fallback to resilient matching by normalized customer name and product name
  if (!pendingRows.length && (filters.customerName || filters.productName)) {
    const cleanCustomer = (filters.customerName || '').trim().toLowerCase();
    const cleanProduct = (filters.productName || '').trim().toLowerCase();
    const allPending = await queryAll<PendingShopFloorProcess>(
      `SELECT * FROM shop_floor_pending_processes WHERE status = 'pending' AND qty_missing > 0 ORDER BY created_at ASC`,
      [],
    );
    pendingRows = allPending.filter((row) => {
      const rowCust = String(row.partner_name || '').trim().toLowerCase();
      const rowProd = String(row.product_name || '').trim().toLowerCase();
      const custMatch = Boolean(cleanCustomer && (rowCust.includes(cleanCustomer) || cleanCustomer.includes(rowCust)));
      const prodMatch = Boolean(cleanProduct && (rowProd.includes(cleanProduct) || cleanProduct.includes(rowProd)));
      return (
        (custMatch && prodMatch) ||
        (filters.productId > 0 && row.product_id === filters.productId && custMatch) ||
        (filters.partnerId > 0 && row.partner_id === filters.partnerId && prodMatch)
      );
    });
  }

  let remaining = filters.quantity;
  const isNoBackorder = Boolean(filters.noBackorder);
  const updated: PendingShopFloorProcess[] = [];
  const now = appDateTime();

  for (const row of pendingRows) {
    if (remaining <= 0) break;
    const missing = Number(row.qty_missing || 0);
    const applied = Math.min(remaining, missing);
    remaining -= applied;
    const newMissing = isNoBackorder ? 0 : (missing - applied);
    const newReserved = Number(row.qty_reserved || 0) + applied;
    const isFullyLoaded = newMissing <= 0;
    const newStatus = isFullyLoaded ? 'loaded' : 'pending';
    const noBackorderClosed = isNoBackorder ? 1 : (row.no_backorder_closed ? 1 : 0);

    await execute(
      `UPDATE shop_floor_pending_processes
       SET qty_reserved = ?, qty_missing = ?, status = ?, no_backorder_closed = ?,
           loaded_at = ?, loaded_by = ?, updated_at = ?
       WHERE id = ?`,
      [
        newReserved,
        newMissing,
        newStatus,
        noBackorderClosed,
        isFullyLoaded ? now : row.loaded_at,
        isFullyLoaded ? filters.loadedBy : row.loaded_by,
        now,
        row.id,
      ],
    );

    updated.push({
      ...row,
      qty_reserved: newReserved,
      qty_missing: newMissing,
      status: newStatus as PendingShopFloorProcessStatus,
      no_backorder_closed: Boolean(noBackorderClosed),
      loaded_at: isFullyLoaded ? now : row.loaded_at,
      loaded_by: isFullyLoaded ? filters.loadedBy : row.loaded_by,
      updated_at: now,
    });
  }

  return updated;
}

export async function reconcilePendingProcessesWithBoardLogs(): Promise<number> {
  // Safe no-op or strictly non-reverted recent logs to prevent wiping active shortage cards
  return 0;
}

export async function deleteStaleCompletedProcesses(olderThanDays = 7): Promise<void> {
  const cutoff = appDateTimeFromNow(-olderThanDays * 24 * 60 * 60 * 1000);
  await execute(
    `DELETE FROM shop_floor_pending_processes
     WHERE status IN ('loaded', 'synced') AND updated_at < ?`,
    [cutoff],
  );
}

export async function unmarkPendingShopFloorProcessesLoaded(filters: {
  partnerId: number;
  productId: number;
  customerName?: string;
  productName?: string;
  quantity: number;
}): Promise<PendingShopFloorProcess[]> {
  invalidatePendingShopFloorProcessesCache();
  let loadedRows = await queryAll<PendingShopFloorProcess>(
    `SELECT * FROM shop_floor_pending_processes
     WHERE partner_id = ? AND product_id = ? AND (status = 'loaded' OR qty_reserved > 0)
     ORDER BY updated_at DESC`,
    [filters.partnerId, filters.productId],
  );

  if (!loadedRows.length && (filters.customerName || filters.productName)) {
    const cleanCustomer = (filters.customerName || '').trim().toLowerCase();
    const cleanProduct = (filters.productName || '').trim().toLowerCase();
    const allRows = await queryAll<PendingShopFloorProcess>(
      `SELECT * FROM shop_floor_pending_processes WHERE (status = 'loaded' OR qty_reserved > 0) ORDER BY updated_at DESC`,
      [],
    );
    loadedRows = allRows.filter((row) => {
      const rowCust = String(row.partner_name || '').trim().toLowerCase();
      const rowProd = String(row.product_name || '').trim().toLowerCase();
      const custMatch = Boolean(cleanCustomer && (rowCust.includes(cleanCustomer) || cleanCustomer.includes(rowCust)));
      const prodMatch = Boolean(cleanProduct && (rowProd.includes(cleanProduct) || cleanProduct.includes(rowProd)));
      return (
        (custMatch && prodMatch) ||
        (filters.productId > 0 && row.product_id === filters.productId && custMatch) ||
        (filters.partnerId > 0 && row.partner_id === filters.partnerId && prodMatch)
      );
    });
  }

  let remaining = filters.quantity;
  const updated: PendingShopFloorProcess[] = [];
  const now = appDateTime();

  for (const row of loadedRows) {
    if (remaining <= 0) break;
    const reserved = Number(row.qty_reserved || 0);
    const effectiveAvailable = reserved > 0 ? reserved : Math.max(1, Number(row.qty_needed || remaining) - Number(row.qty_missing || 0));
    const toUnload = Math.min(remaining, effectiveAvailable);
    if (toUnload <= 0) continue;
    remaining -= toUnload;
    const newReserved = Math.max(0, reserved - toUnload);
    const newMissing = Math.max(Number(row.qty_missing || 0) + toUnload, Number(row.qty_needed || toUnload));

    await execute(
      `UPDATE shop_floor_pending_processes
       SET qty_reserved = ?, qty_missing = ?, status = 'pending', no_backorder_closed = 0,
           loaded_at = NULL, loaded_by = NULL, updated_at = ?
       WHERE id = ?`,
      [newReserved, newMissing, now, row.id],
    );

    updated.push({
      ...row,
      qty_reserved: newReserved,
      qty_missing: newMissing,
      status: 'pending',
      no_backorder_closed: false,
      loaded_at: null,
      loaded_by: null,
      updated_at: now,
    });
  }

  return updated;
}

export async function getActiveBoardIntakeLogs(): Promise<Array<{
  id: string;
  partner_id: number;
  customer_name: string;
  product_id: number;
  product_name: string;
  quantity: number;
  actor_name?: string | null;
  actor_email?: string | null;
  gate?: string | null;
  vehicle_registration?: string | null;
  arrival_date?: string | null;
  arrival_time?: string | null;
  created_at?: string | null;
}>> {
  return queryAll<{
    id: string;
    partner_id: number;
    customer_name: string;
    product_id: number;
    product_name: string;
    quantity: number;
    actor_name?: string | null;
    actor_email?: string | null;
    gate?: string | null;
    vehicle_registration?: string | null;
    arrival_date?: string | null;
    arrival_time?: string | null;
    created_at?: string | null;
  }>(
    `SELECT id, partner_id, customer_name, product_id, product_name, quantity,
            actor_name, actor_email, gate, vehicle_registration, arrival_date, arrival_time, created_at
     FROM board_intake_queue
     WHERE status IN ('synced', 'processing', 'pending')
       AND reverted_at IS NULL
       AND status NOT IN ('reverted', 'reverting')`,
    [],
  );
}

export async function getLoadedShopFloorPendingProcesses(): Promise<Array<{
  id: string;
  mo_id: number;
  mo_name?: string;
  origin?: string | null;
  partner_id: number;
  partner_name: string;
  product_id: number;
  product_name: string;
  qty_needed: number;
  qty_reserved: number;
  qty_missing: number;
  status: string;
}>> {
  return queryAll<{
    id: string;
    mo_id: number;
    mo_name?: string;
    origin?: string | null;
    partner_id: number;
    partner_name: string;
    product_id: number;
    product_name: string;
    qty_needed: number;
    qty_reserved: number;
    qty_missing: number;
    status: string;
  }>(
    `SELECT id, mo_id, mo_name, origin, partner_id, partner_name, product_id, product_name,
            qty_needed, qty_reserved, qty_missing, status
     FROM shop_floor_pending_processes
     WHERE status = 'loaded' OR qty_missing = 0 OR qty_reserved >= qty_needed`,
    [],
  );
}

export async function pruneStalePendingProcessesForActiveMos(
  activeMoIds: number[],
  validKeys: string[],
  poCoveredKeys: string[] = [],
  cancelledMoIds: number[] = [],
): Promise<void> {
  invalidatePendingShopFloorProcessesCache();
  await execute(
    `DELETE FROM shop_floor_pending_processes WHERE mo_name LIKE 'VA/%' OR partner_name = 'URBAN VIBE 2' OR partner_id = 350`,
    [],
  );

  if (cancelledMoIds.length > 0) {
    const placeholders = cancelledMoIds.map(() => '?').join(', ');
    await execute(
      `DELETE FROM shop_floor_pending_processes WHERE mo_id IN (${placeholders})`,
      cancelledMoIds,
    );
  }

  const existingPending = await queryAll<{
    id: string;
    mo_id: number;
    mo_name?: string;
    origin?: string | null;
    product_id: number;
    partner_id: number;
    partner_name: string;
    product_name: string;
    qty_needed: number;
    is_mo_closed?: number | boolean;
  }>(
    `SELECT id, mo_id, mo_name, origin, product_id, partner_id, partner_name, product_name, qty_needed, is_mo_closed
     FROM shop_floor_pending_processes WHERE status = 'pending'`,
  );
  if (!existingPending.length) return;

  // Load all active (non-reverted) board intake history logs
  const activeLogs = await getActiveBoardIntakeLogs();

  const poCoveredKeySet = new Set(poCoveredKeys);
  const activeSet = new Set(activeMoIds);
  const validKeySet = new Set(validKeys);
  const cancelledMoSet = new Set(cancelledMoIds);

  const idsToDelete: string[] = [];

  for (const row of existingPending) {
    // 0. If MO is cancelled in Odoo, it will not be produced, so it must not need stock
    if (cancelledMoSet.has(row.mo_id)) {
      idsToDelete.push(row.id);
      continue;
    }

    const compositeKey = `${row.mo_id}_${row.product_id}`;
    const nameKey = `${row.mo_name}_${row.product_id}`;

    // 1. If requirement is covered by a confirmed/received Purchase Order, it must not show as needed from client
    if (poCoveredKeySet.has(row.id) || poCoveredKeySet.has(compositeKey) || poCoveredKeySet.has(nameKey)) {
      idsToDelete.push(row.id);
      continue;
    }

    // 2. Check if a matching history log exists in board_intake_queue
    const cleanCustomer = String(row.partner_name || '').trim().toLowerCase();
    const cleanProduct = String(row.product_name || '').trim().toLowerCase();
    const rowPid = Number(row.partner_id || 0);
    const rowProdId = Number(row.product_id || 0);

    const matchingLogs = activeLogs.filter((log) => {
      const logPid = Number(log.partner_id || 0);
      const logProdId = Number(log.product_id || 0);
      const logCust = String(log.customer_name || '').trim().toLowerCase();
      const logProd = String(log.product_name || '').trim().toLowerCase();

      const custMatch = Boolean(
        (rowPid > 0 && logPid > 0 && rowPid === logPid) ||
        (cleanCustomer && (logCust.includes(cleanCustomer) || cleanCustomer.includes(logCust)))
      );
      const prodMatch = Boolean(
        (rowProdId > 0 && logProdId > 0 && rowProdId === logProdId) ||
        (cleanProduct && (logProd.includes(cleanProduct) || cleanProduct.includes(logProd)))
      );
      return custMatch && prodMatch;
    });

    const hasMatchingHistoryLog = matchingLogs.length > 0;
    const isMoClosed = !activeSet.has(row.mo_id);

    // RULE: "make sure that a board log request under add stock area only disappears if a history log that matches it appears"
    // If NO matching history log exists in board_intake_queue, it must NEVER be deleted,
    // even if the MO closed in Odoo shop floor or used another person's stock!
    if (!hasMatchingHistoryLog) {
      if (isMoClosed && !row.is_mo_closed) {
        await execute(
          `UPDATE shop_floor_pending_processes SET is_mo_closed = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [row.id],
        );
      } else if (!isMoClosed && row.is_mo_closed) {
        await execute(
          `UPDATE shop_floor_pending_processes SET is_mo_closed = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [row.id],
        );
      }
      continue; // PRESERVE IT! DO NOT DELETE!
    }

    // If a matching history log DOES exist:
    // Check if the total logged quantity fulfills the requirement
    const totalLogged = matchingLogs.reduce((sum, l) => sum + Number(l.quantity || 0), 0);
    const isNotInOdooRequirements = !validKeySet.has(row.id) && !validKeySet.has(compositeKey);
    if (totalLogged >= Number(row.qty_needed || 0) || (isNotInOdooRequirements && totalLogged > 0)) {
      // If MO is closed or no longer pending in Odoo, it has been fulfilled by history log
      if (isMoClosed || isNotInOdooRequirements) {
        await execute(
          `UPDATE shop_floor_pending_processes
           SET status = 'loaded',
               qty_needed = CASE WHEN qty_needed > ? THEN ? ELSE qty_needed END,
               qty_reserved = CASE WHEN qty_needed > ? THEN ? ELSE qty_reserved END,
               qty_missing = 0,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [totalLogged, totalLogged, totalLogged, totalLogged, row.id],
        );
      }
    } else {
      // Partial history log exists, but requirement is still unfulfilled!
      // If the MO was closed in Odoo, mark is_mo_closed = 1 so operators know work order closed without full stock logged
      if (isMoClosed && !row.is_mo_closed) {
        await execute(
          `UPDATE shop_floor_pending_processes SET is_mo_closed = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [row.id],
        );
      } else if (!isMoClosed && row.is_mo_closed) {
        await execute(
          `UPDATE shop_floor_pending_processes SET is_mo_closed = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [row.id],
        );
      }
    }
  }

  if (idsToDelete.length > 0) {
    for (const id of idsToDelete) {
      await execute('DELETE FROM shop_floor_pending_processes WHERE id = ?', [id]);
    }
  }
}

// ─── Cross-Company PO Logs (Tax Option: ETR moved to Company 3) ───────

export async function upsertCrossCompanyPoLog(entry: {
  source_po_id: number;
  source_po_name: string;
  source_company_id?: number;
  target_company_id?: number;
  target_po_id?: number | null;
  target_po_name?: string | null;
  partner_id?: number | null;
  partner_name?: string | null;
  tax_option?: string;
  amount_total?: number | null;
  currency?: string | null;
  source_state?: string | null;
  target_state?: string | null;
  origin?: string | null;
  bill_id?: number | null;
  bill_name?: string | null;
  payment_id?: number | null;
  payment_name?: string | null;
  action: string;
  message?: string | null;
  moved_at?: string;
}): Promise<string> {
  const targetCompanyId = entry.target_company_id ?? 3;
  const sourceCompanyId = entry.source_company_id ?? 1;
  const taxOption = entry.tax_option || 'ETR';
  const movedAt = entry.moved_at || new Date().toISOString().replace('T', ' ').slice(0, 19);

  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM cross_company_po_logs WHERE source_po_id = ? AND target_company_id = ? LIMIT 1`,
    [entry.source_po_id, targetCompanyId],
  );

  if (existing) {
    await execute(
      `UPDATE cross_company_po_logs
       SET source_po_name = ?,
           target_po_id = COALESCE(?, target_po_id),
           target_po_name = COALESCE(?, target_po_name),
           partner_id = COALESCE(?, partner_id),
           partner_name = COALESCE(?, partner_name),
           tax_option = ?,
           amount_total = COALESCE(?, amount_total),
           currency = COALESCE(?, currency),
           source_state = COALESCE(?, source_state),
           target_state = COALESCE(?, target_state),
           origin = COALESCE(?, origin),
           bill_id = COALESCE(?, bill_id),
           bill_name = COALESCE(?, bill_name),
           payment_id = COALESCE(?, payment_id),
           payment_name = COALESCE(?, payment_name),
           action = ?,
           message = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [
        entry.source_po_name,
        entry.target_po_id ?? null,
        entry.target_po_name ?? null,
        entry.partner_id ?? null,
        entry.partner_name ?? null,
        taxOption,
        entry.amount_total ?? null,
        entry.currency ?? 'KES',
        entry.source_state ?? null,
        entry.target_state ?? null,
        entry.origin ?? null,
        entry.bill_id ?? null,
        entry.bill_name ?? null,
        entry.payment_id ?? null,
        entry.payment_name ?? null,
        entry.action,
        entry.message ?? null,
        existing.id,
      ],
    );
    return existing.id;
  }

  const id = randomUUID();
  await execute(
    `INSERT INTO cross_company_po_logs (
       id, source_po_id, source_po_name, source_company_id, target_company_id,
       target_po_id, target_po_name, partner_id, partner_name, tax_option,
       amount_total, currency, source_state, target_state, origin,
       bill_id, bill_name, payment_id, payment_name, action, message, moved_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      entry.source_po_id,
      entry.source_po_name,
      sourceCompanyId,
      targetCompanyId,
      entry.target_po_id ?? null,
      entry.target_po_name ?? null,
      entry.partner_id ?? null,
      entry.partner_name ?? null,
      taxOption,
      entry.amount_total ?? null,
      entry.currency ?? 'KES',
      entry.source_state ?? null,
      entry.target_state ?? null,
      entry.origin ?? null,
      entry.bill_id ?? null,
      entry.bill_name ?? null,
      entry.payment_id ?? null,
      entry.payment_name ?? null,
      entry.action,
      entry.message ?? null,
      movedAt,
    ],
  );
  return id;
}

export async function getCrossCompanyPoLogs(options: {
  limit?: number;
  offset?: number;
  search?: string;
  targetCompanyId?: number;
} = {}): Promise<CrossCompanyPoLogEntry[]> {
  const limit = Math.max(1, Math.min(200, options.limit ?? 50));
  const offset = Math.max(0, options.offset ?? 0);
  const targetCompanyId = options.targetCompanyId ?? 3;
  const search = options.search?.trim();

  if (search) {
    const term = `%${search}%`;
    return queryAll<CrossCompanyPoLogEntry>(
      `SELECT * FROM cross_company_po_logs
       WHERE target_company_id = ?
         AND (source_po_name LIKE ? OR target_po_name LIKE ? OR partner_name LIKE ? OR bill_name LIKE ? OR payment_name LIKE ?)
       ORDER BY moved_at DESC, created_at DESC
       LIMIT ? OFFSET ?`,
      [targetCompanyId, term, term, term, term, term, limit, offset],
    );
  }

  return queryAll<CrossCompanyPoLogEntry>(
    `SELECT * FROM cross_company_po_logs
     WHERE target_company_id = ?
     ORDER BY moved_at DESC, created_at DESC
     LIMIT ? OFFSET ?`,
    [targetCompanyId, limit, offset],
  );
}

export async function getCrossCompanyPoLogsCount(options: {
  search?: string;
  targetCompanyId?: number;
} = {}): Promise<number> {
  const targetCompanyId = options.targetCompanyId ?? 3;
  const search = options.search?.trim();

  if (search) {
    const term = `%${search}%`;
    const row = await queryOne<{ count: number }>(
      `SELECT COUNT(*) as count FROM cross_company_po_logs
       WHERE target_company_id = ?
         AND (source_po_name LIKE ? OR target_po_name LIKE ? OR partner_name LIKE ? OR bill_name LIKE ? OR payment_name LIKE ?)`,
      [targetCompanyId, term, term, term, term, term],
    );
    return Number(row?.count || 0);
  }

  const row = await queryOne<{ count: number }>(
    `SELECT COUNT(*) as count FROM cross_company_po_logs WHERE target_company_id = ?`,
    [targetCompanyId],
  );
  return Number(row?.count || 0);
}

export async function getCrossCompanyPoLogBySourcePoId(
  sourcePoId: number,
  targetCompanyId = 3,
): Promise<CrossCompanyPoLogEntry | null> {
  return queryOne<CrossCompanyPoLogEntry>(
    `SELECT * FROM cross_company_po_logs WHERE source_po_id = ? AND target_company_id = ? LIMIT 1`,
    [sourcePoId, targetCompanyId],
  );
}

/**
 * Removes bogus rows that were logged from native Company 3 SO/MO POs
 * (which never had a Company 1 source PO) rather than true Company 1 -> Company 3 ETR PO transfers.
 */
export async function purgeInvalidCrossCompanyPoLogs(targetCompanyId = 3): Promise<void> {
  await execute(
    `DELETE FROM cross_company_po_logs
     WHERE target_company_id = ?
       AND (
         source_state = 'unknown'
         OR (target_po_id IS NOT NULL AND source_po_id = target_po_id)
         OR source_po_name IS NULL
         OR source_po_name NOT LIKE 'P%'
       )`,
    [targetCompanyId],
  );
}

