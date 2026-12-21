"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readMailConfig = readMailConfig;
exports.getSettings = getSettings;
exports.saveSettings = saveSettings;
exports.getGeminiOAuthCredentials = getGeminiOAuthCredentials;
exports.getGeminiOAuthClientConfig = getGeminiOAuthClientConfig;
exports.saveGeminiOAuthCredentials = saveGeminiOAuthCredentials;
exports.updateGeminiOAuthAccessToken = updateGeminiOAuthAccessToken;
exports.clearGeminiOAuthCredentials = clearGeminiOAuthCredentials;
exports.getCachedModelFields = getCachedModelFields;
exports.saveCachedModelFields = saveCachedModelFields;
exports.clearCachedModelFields = clearCachedModelFields;
exports.insertSchedulerRun = insertSchedulerRun;
exports.updateSchedulerRun = updateSchedulerRun;
exports.getSchedulerRunById = getSchedulerRunById;
exports.getRecentSchedulerRuns = getRecentSchedulerRuns;
exports.getRecentDashboardSchedulerRuns = getRecentDashboardSchedulerRuns;
exports.getSchedulerRuntimeState = getSchedulerRuntimeState;
exports.acquireSchedulerRunLock = acquireSchedulerRunLock;
exports.markOrphanedStartedRunsAsFailed = markOrphanedStartedRunsAsFailed;
exports.clearStaleSchedulerRunLock = clearStaleSchedulerRunLock;
exports.touchSchedulerRunLock = touchSchedulerRunLock;
exports.releaseSchedulerRunLock = releaseSchedulerRunLock;
exports.requestSchedulerStop = requestSchedulerStop;
exports.markSchedulerRunSucceeded = markSchedulerRunSucceeded;
exports.markSchedulerRunFailed = markSchedulerRunFailed;
exports.updateConnectionStatus = updateConnectionStatus;
exports.createMpesaStatementBatch = createMpesaStatementBatch;
exports.replaceMpesaStatementBatchExtraction = replaceMpesaStatementBatchExtraction;
exports.getRecentMpesaStatementBatches = getRecentMpesaStatementBatches;
exports.getMpesaStatementBatchesWithOpenReviewCounts = getMpesaStatementBatchesWithOpenReviewCounts;
exports.hasMpesaStatementUploadedSince = hasMpesaStatementUploadedSince;
exports.hasMpesaReviewNotificationSince = hasMpesaReviewNotificationSince;
exports.getMpesaStatementBatchById = getMpesaStatementBatchById;
exports.markMpesaStatementBatchProcessing = markMpesaStatementBatchProcessing;
exports.markMpesaStatementBatchExtractionFailed = markMpesaStatementBatchExtractionFailed;
exports.createMpesaExtractionJob = createMpesaExtractionJob;
exports.getMpesaExtractionJobById = getMpesaExtractionJobById;
exports.claimNextMpesaExtractionJob = claimNextMpesaExtractionJob;
exports.completeMpesaExtractionJob = completeMpesaExtractionJob;
exports.createInvoiceExtractionJob = createInvoiceExtractionJob;
exports.getInvoiceExtractionJobById = getInvoiceExtractionJobById;
exports.claimNextInvoiceExtractionJob = claimNextInvoiceExtractionJob;
exports.updateInvoiceExtractionJobProgress = updateInvoiceExtractionJobProgress;
exports.completeInvoiceExtractionJob = completeInvoiceExtractionJob;
exports.scheduleMpesaExtractionJobRetry = scheduleMpesaExtractionJobRetry;
exports.scheduleInvoiceExtractionJobRetry = scheduleInvoiceExtractionJobRetry;
exports.getExtractionQueueHealth = getExtractionQueueHealth;
exports.retryMpesaExtractionJob = retryMpesaExtractionJob;
exports.retryInvoiceExtractionJob = retryInvoiceExtractionJob;
exports.reclaimStaleMpesaExtractionJobs = reclaimStaleMpesaExtractionJobs;
exports.touchMpesaExtractionJob = touchMpesaExtractionJob;
exports.reclaimStaleInvoiceExtractionJobs = reclaimStaleInvoiceExtractionJobs;
exports.touchInvoiceExtractionJob = touchInvoiceExtractionJob;
exports.createPoBillManualJob = createPoBillManualJob;
exports.getPoBillManualJobById = getPoBillManualJobById;
exports.claimNextPoBillManualJob = claimNextPoBillManualJob;
exports.completePoBillManualJob = completePoBillManualJob;
exports.cleanupOrphanedPoBillManualJobs = cleanupOrphanedPoBillManualJobs;
exports.reclaimStalePoBillManualJobs = reclaimStalePoBillManualJobs;
exports.touchPoBillManualJob = touchPoBillManualJob;
exports.enqueueShopFloorValidationJob = enqueueShopFloorValidationJob;
exports.getShopFloorValidationJobById = getShopFloorValidationJobById;
exports.claimNextShopFloorValidationJob = claimNextShopFloorValidationJob;
exports.completeShopFloorValidationJob = completeShopFloorValidationJob;
exports.touchShopFloorValidationJob = touchShopFloorValidationJob;
exports.reclaimStaleShopFloorValidationJobs = reclaimStaleShopFloorValidationJobs;
exports.getActiveShopFloorValidationJobs = getActiveShopFloorValidationJobs;
exports.getRecentShopFloorValidationJobs = getRecentShopFloorValidationJobs;
exports.deleteMpesaStatementBatch = deleteMpesaStatementBatch;
exports.getMpesaTransactionsByBatchId = getMpesaTransactionsByBatchId;
exports.getMpesaTransactionsByIds = getMpesaTransactionsByIds;
exports.getMpesaTransactionExplorerOptions = getMpesaTransactionExplorerOptions;
exports.getMpesaTransactionExplorerRows = getMpesaTransactionExplorerRows;
exports.getReviewedSalaryAdvanceTransactionsByPeriod = getReviewedSalaryAdvanceTransactionsByPeriod;
exports.getMatchedOutgoingTransactionsSince = getMatchedOutgoingTransactionsSince;
exports.getMatchedIncomingTransactionsSince = getMatchedIncomingTransactionsSince;
exports.autoVerifyMpesaTransactionsByRule = autoVerifyMpesaTransactionsByRule;
exports.updateMpesaTransactions = updateMpesaTransactions;
exports.updateMpesaTransactionAdminReviewFields = updateMpesaTransactionAdminReviewFields;
exports.insertLog = insertLog;
exports.getRecentLogs = getRecentLogs;
exports.getSentReportLogs = getSentReportLogs;
exports.insertHistory = insertHistory;
exports.updateHistory = updateHistory;
exports.getHistoryById = getHistoryById;
exports.getRecentHistory = getRecentHistory;
exports.insertExtractedResult = insertExtractedResult;
exports.getExtractedResultByHistoryId = getExtractedResultByHistoryId;
exports.getLatestExtractedResultByOrderId = getLatestExtractedResultByOrderId;
exports.getLatestExtractedResultByOrderName = getLatestExtractedResultByOrderName;
exports.getProcessedStockVariantIds = getProcessedStockVariantIds;
exports.getUnreversedProcessedStockItemsForOrder = getUnreversedProcessedStockItemsForOrder;
exports.insertProcessedStockItem = insertProcessedStockItem;
exports.markProcessedStockItemReversed = markProcessedStockItemReversed;
exports.hasPoBillUnreadableNotification = hasPoBillUnreadableNotification;
exports.recordPoBillUnreadableNotification = recordPoBillUnreadableNotification;
exports.hasAiCredentialFailureNotification = hasAiCredentialFailureNotification;
exports.recordAiCredentialFailureNotification = recordAiCredentialFailureNotification;
exports.getPoBillProcessedDocumentsByAttachmentIds = getPoBillProcessedDocumentsByAttachmentIds;
exports.resetPoBillExhaustedDocuments = resetPoBillExhaustedDocuments;
exports.getPoBillProcessedDocumentsByInvoiceFingerprint = getPoBillProcessedDocumentsByInvoiceFingerprint;
exports.getLatestPoBillProcessedDocumentsByPurchaseOrderIds = getLatestPoBillProcessedDocumentsByPurchaseOrderIds;
exports.upsertPoBillProcessedDocument = upsertPoBillProcessedDocument;
exports.acquirePoBillProcessingLock = acquirePoBillProcessingLock;
exports.releasePoBillProcessingLock = releasePoBillProcessingLock;
exports.acquireStockProcessingLock = acquireStockProcessingLock;
exports.releaseStockProcessingLock = releaseStockProcessingLock;
exports.isStockProcessingLocked = isStockProcessingLocked;
exports.insertAuthLoginChallenge = insertAuthLoginChallenge;
exports.getLatestActiveAuthLoginChallenge = getLatestActiveAuthLoginChallenge;
exports.updateAuthLoginChallenge = updateAuthLoginChallenge;
exports.consumeAllAuthChallengesForEmail = consumeAllAuthChallengesForEmail;
exports.insertAuthSession = insertAuthSession;
exports.getAuthSession = getAuthSession;
exports.touchAuthSession = touchAuthSession;
exports.revokeAuthSession = revokeAuthSession;
exports.revokeExpiredAuthSessions = revokeExpiredAuthSessions;
exports.insertAuthAttempt = insertAuthAttempt;
exports.countRecentAuthAttempts = countRecentAuthAttempts;
exports.insertAuthLoginEvent = insertAuthLoginEvent;
exports.getRecentAuthLoginEvents = getRecentAuthLoginEvents;
exports.getAuthUserLastSeenByEmail = getAuthUserLastSeenByEmail;
exports.upsertApprovedAuthUser = upsertApprovedAuthUser;
exports.getApprovedAuthUserByEmail = getApprovedAuthUserByEmail;
exports.getApprovedAuthUsers = getApprovedAuthUsers;
exports.countApprovedAuthUsers = countApprovedAuthUsers;
exports.getAppUserProfile = getAppUserProfile;
exports.saveAppUserProfile = saveAppUserProfile;
exports.getAllAppUserProfiles = getAllAppUserProfiles;
exports.updateUserPhoto = updateUserPhoto;
exports.invalidateShopFloorOperatorsRamCache = invalidateShopFloorOperatorsRamCache;
exports.getShopFloorOperatorsFromDb = getShopFloorOperatorsFromDb;
exports.upsertShopFloorOperators = upsertShopFloorOperators;
exports.getShopFloorOperatorByPin = getShopFloorOperatorByPin;
exports.deactivateShopFloorOperatorsNotIn = deactivateShopFloorOperatorsNotIn;
exports.updateShopFloorOperatorPhoto = updateShopFloorOperatorPhoto;
exports.getStockProductMirror = getStockProductMirror;
exports.upsertStockProductMirror = upsertStockProductMirror;
exports.removeStockProductsNotIn = removeStockProductsNotIn;
exports.updateStockProductMirrorQuantity = updateStockProductMirrorQuantity;
exports.markStockProductMirrorSyncFailed = markStockProductMirrorSyncFailed;
exports.getCustomerPartnerMirror = getCustomerPartnerMirror;
exports.searchCustomerPartnerMirror = searchCustomerPartnerMirror;
exports.upsertCustomerPartnerMirror = upsertCustomerPartnerMirror;
exports.getCustomerPartnerMirrorCount = getCustomerPartnerMirrorCount;
exports.getCustomerPartnerMirrorLastSyncedAt = getCustomerPartnerMirrorLastSyncedAt;
exports.createStaffOnboardingApplication = createStaffOnboardingApplication;
exports.updateStaffOnboardingSync = updateStaffOnboardingSync;
exports.importStaffOnboardingApplication = importStaffOnboardingApplication;
exports.getStaffOnboardingApplications = getStaffOnboardingApplications;
exports.getStaffOnboardingApplication = getStaffOnboardingApplication;
exports.beginStaffOnboardingApproval = beginStaffOnboardingApproval;
exports.finishStaffOnboardingApproval = finishStaffOnboardingApproval;
exports.createBoardIntakeQueueEntry = createBoardIntakeQueueEntry;
exports.updateBoardIntakeQueueEntry = updateBoardIntakeQueueEntry;
exports.matchBoardIntakeQueueEntryClient = matchBoardIntakeQueueEntryClient;
exports.getRecentBoardIntakeQueueEntries = getRecentBoardIntakeQueueEntries;
exports.countBoardIntakeQueueEntries = countBoardIntakeQueueEntries;
exports.getContinuousBoardIntakeLogs = getContinuousBoardIntakeLogs;
exports.getBoardIntakeQueueDateCounts = getBoardIntakeQueueDateCounts;
exports.getBoardIntakeQueueEntry = getBoardIntakeQueueEntry;
exports.findActiveBoardIntakeLogsByPartnerOrProduct = findActiveBoardIntakeLogsByPartnerOrProduct;
exports.claimBoardIntakeRevert = claimBoardIntakeRevert;
exports.finishBoardIntakeRevert = finishBoardIntakeRevert;
exports.finishBoardIntakePartialRevert = finishBoardIntakePartialRevert;
exports.releaseBoardIntakeRevert = releaseBoardIntakeRevert;
exports.claimBoardIntakeQueueEntry = claimBoardIntakeQueueEntry;
exports.getDueBoardIntakeQueueEntries = getDueBoardIntakeQueueEntries;
exports.releaseStaleBoardIntakeQueueEntry = releaseStaleBoardIntakeQueueEntry;
exports.getBoardIntakeLoggingReport = getBoardIntakeLoggingReport;
exports.getRecentBoardIntakeForAudit = getRecentBoardIntakeForAudit;
exports.getBoardIntakesForDailyReport = getBoardIntakesForDailyReport;
exports.getActiveBoardIntakesInRange = getActiveBoardIntakesInRange;
exports.getShopFloorIncidents = getShopFloorIncidents;
exports.createShopFloorIncident = createShopFloorIncident;
exports.resolveShopFloorIncident = resolveShopFloorIncident;
exports.getShopFloorAssignedItems = getShopFloorAssignedItems;
exports.assignShopFloorItem = assignShopFloorItem;
exports.getShopFloorFeatureFlags = getShopFloorFeatureFlags;
exports.saveShopFloorFeatureFlags = saveShopFloorFeatureFlags;
exports.getShopFloorDashboardSnapshot = getShopFloorDashboardSnapshot;
exports.saveShopFloorDashboardSnapshot = saveShopFloorDashboardSnapshot;
exports.getShopFloorSharedCache = getShopFloorSharedCache;
exports.saveShopFloorSharedCache = saveShopFloorSharedCache;
exports.deleteShopFloorSharedCache = deleteShopFloorSharedCache;
exports.deleteShopFloorSharedCachePrefix = deleteShopFloorSharedCachePrefix;
exports.deleteShopFloorDashboardSnapshot = deleteShopFloorDashboardSnapshot;
exports.invalidatePendingShopFloorProcessesCache = invalidatePendingShopFloorProcessesCache;
exports.getPendingShopFloorProcesses = getPendingShopFloorProcesses;
exports.getPendingShopFloorProcessesCount = getPendingShopFloorProcessesCount;
exports.upsertPendingShopFloorProcesses = upsertPendingShopFloorProcesses;
exports.markPendingShopFloorProcessesLoaded = markPendingShopFloorProcessesLoaded;
exports.reconcilePendingProcessesWithBoardLogs = reconcilePendingProcessesWithBoardLogs;
exports.deleteStaleCompletedProcesses = deleteStaleCompletedProcesses;
exports.unmarkPendingShopFloorProcessesLoaded = unmarkPendingShopFloorProcessesLoaded;
exports.getActiveBoardIntakeLogs = getActiveBoardIntakeLogs;
exports.getLoadedShopFloorPendingProcesses = getLoadedShopFloorPendingProcesses;
exports.pruneStalePendingProcessesForActiveMos = pruneStalePendingProcessesForActiveMos;
exports.upsertCrossCompanyPoLog = upsertCrossCompanyPoLog;
exports.getCrossCompanyPoLogs = getCrossCompanyPoLogs;
exports.getCrossCompanyPoLogsCount = getCrossCompanyPoLogsCount;
exports.getCrossCompanyPoLogBySourcePoId = getCrossCompanyPoLogBySourcePoId;
exports.purgeInvalidCrossCompanyPoLogs = purgeInvalidCrossCompanyPoLogs;
const crypto_1 = require("crypto");
const uuid_1 = require("uuid");
const db_1 = require("./db");
const crypto_2 = require("../utils/crypto");
const helpers_1 = require("../utils/helpers");
const dateTime_1 = require("../utils/dateTime");
const env_1 = require("../utils/env");
const shopFloorReporting_1 = require("../utils/shopFloorReporting");
function nowMinusMinutesIso(windowMinutes) {
    return (0, dateTime_1.appDateTimeFromNow)(-Math.max(1, windowMinutes) * 60 * 1000);
}
function getSchedulerLockStaleMinutes() {
    const configuredMinutes = Number(env_1.env.SCHEDULER_LOCK_STALE_MINUTES || 8);
    return Number.isFinite(configuredMinutes) && configuredMinutes > 0 ? Math.min(15, configuredMinutes) : 8;
}
function getSchedulerLockStaleMs() {
    return getSchedulerLockStaleMinutes() * 60 * 1000;
}
const SCHEDULER_MAX_RUN_DURATION_MINUTES = 25;
function getSchedulerMaxRunDurationMs() {
    return SCHEDULER_MAX_RUN_DURATION_MINUTES * 60 * 1000;
}
function buildStaleRunTimeoutSummary(context, reasonLabel) {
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
function readStoredGeminiOAuthCredentials(payload) {
    const encrypted = typeof payload.geminiOAuth === 'string' ? payload.geminiOAuth : '';
    if (!encrypted)
        return null;
    try {
        const parsed = JSON.parse((0, crypto_2.decryptSecret)(encrypted));
        if (!parsed.refreshToken)
            return null;
        return {
            refreshToken: String(parsed.refreshToken),
            accessToken: String(parsed.accessToken || ''),
            accessTokenExpiresAt: Number(parsed.accessTokenExpiresAt || 0),
            email: String(parsed.email || ''),
            scopes: Array.isArray(parsed.scopes) ? parsed.scopes.map(String) : [],
            connectedAt: String(parsed.connectedAt || ''),
        };
    }
    catch (error) {
        console.warn('[settings] Stored Gemini OAuth credentials could not be decrypted. Reconnect Google Gemini using the current APP_ENCRYPTION_KEY.', error instanceof Error ? error.message : error);
        return null;
    }
}
function readStoredGeminiOAuthClient(payload) {
    const encrypted = typeof payload.geminiOAuthClient === 'string' ? payload.geminiOAuthClient : '';
    if (!encrypted)
        return null;
    try {
        const parsed = JSON.parse((0, crypto_2.decryptSecret)(encrypted));
        if (!parsed.clientId && !parsed.clientSecret)
            return null;
        return {
            clientId: String(parsed.clientId || ''),
            clientSecret: String(parsed.clientSecret || ''),
        };
    }
    catch (error) {
        console.warn('[settings] Stored Gemini OAuth client credentials could not be decrypted. Re-save them from AI settings using the current APP_ENCRYPTION_KEY.', error instanceof Error ? error.message : error);
        return null;
    }
}
function buildGeminiOAuthStatus(rawAi, encryptedKeysPayload) {
    const rawStatus = (rawAi.geminiOAuth || {});
    const credentials = readStoredGeminiOAuthCredentials(encryptedKeysPayload);
    const client = readStoredGeminiOAuthClient(encryptedKeysPayload);
    const clientId = client?.clientId || String(rawStatus.clientId || '') || env_1.env.GOOGLE_GEMINI_OAUTH_CLIENT_ID.trim();
    const hasClientSecret = Boolean(client?.clientSecret || env_1.env.GOOGLE_GEMINI_OAUTH_CLIENT_SECRET.trim());
    return {
        connected: Boolean(credentials?.refreshToken),
        email: credentials?.email || String(rawStatus.email || ''),
        projectId: String(rawStatus.projectId || env_1.env.GOOGLE_GEMINI_PROJECT_ID || ''),
        connectedAt: credentials?.connectedAt || (rawStatus.connectedAt ? String(rawStatus.connectedAt) : null),
        clientId,
        hasClientSecret,
    };
}
async function getSettingsRow() {
    let row = null;
    try {
        row = await (0, db_1.queryOne)(`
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
      `);
    }
    catch (_error) {
        row = await (0, db_1.queryOne)(`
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
      `);
        if (row) {
            row.odoo_shop_floor_password_encrypted = '';
        }
    }
    if (!row) {
        throw new Error('Application settings row is missing.');
    }
    return row;
}
function asRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : {};
}
function stringValue(value, fallback = '') {
    return typeof value === 'string' ? value : fallback;
}
function booleanValue(value, fallback) {
    if (typeof value === 'boolean') {
        return value;
    }
    if (typeof value === 'string') {
        return value === 'true' || value === 'on' || value === '1';
    }
    return fallback;
}
function positiveNumberValue(value, fallback) {
    const parsed = Number(value || '');
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function nonNegativeNumberValue(value, fallback) {
    const parsed = Number(value || '');
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}
function decryptMailPassword(encrypted, accountLabel) {
    if (!encrypted) {
        return '';
    }
    try {
        return (0, crypto_2.decryptSecret)(encrypted);
    }
    catch (error) {
        console.warn(`[settings] Stored SMTP password for ${accountLabel || 'mail account'} could not be decrypted. Re-save Outgoing Mail settings using the current APP_ENCRYPTION_KEY.`, error instanceof Error ? error.message : error);
        return '';
    }
}
function readMailConfig(mailConfigJson) {
    const defaults = (0, helpers_1.createDefaultMailConfig)();
    const raw = (0, helpers_1.safeJsonParse)(mailConfigJson, {});
    const rawAccounts = Array.isArray(raw.accounts) ? raw.accounts : [];
    const sourceAccounts = rawAccounts.length ? rawAccounts : defaults.accounts;
    const accounts = sourceAccounts.map((entry, index) => {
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
    const resolved = {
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
            ];
            const rawList = Array.isArray(raw.automations) ? raw.automations : defaults.automations;
            const result = [];
            const seenSystemKeys = new Set();
            const seenIds = new Set();
            for (let index = 0; index < rawList.length; index++) {
                const item = asRecord(rawList[index]);
                const rawSystemKey = stringValue(item.systemKey, '').trim();
                const rawId = stringValue(item.id, '').trim();
                const rawName = stringValue(item.name, '').trim();
                // Infer systemKey if missing from item.id or item.name
                let systemKey = 'custom';
                if (BUILT_IN_SYSTEM_KEYS.includes(rawSystemKey)) {
                    systemKey = rawSystemKey;
                }
                else if (BUILT_IN_SYSTEM_KEYS.includes(rawId)) {
                    systemKey = rawId;
                }
                else if (/mo.*shortage|stock.*shortage/i.test(rawName) || /mo-stock-shortage/i.test(rawId)) {
                    systemKey = 'mo-stock-shortage-report';
                }
                else if (/weekly.*report|shop.*floor.*report/i.test(rawName) || /weekly-shop-floor-report/i.test(rawId)) {
                    systemKey = 'weekly-shop-floor-report';
                }
                else if (/task.*reminder|shop.*floor.*reminder/i.test(rawName) || /shop-floor-reminders/i.test(rawId)) {
                    systemKey = 'shop-floor-reminders';
                }
                else if (/mpesa|m-pesa/i.test(rawName) || /mpesa-review/i.test(rawId)) {
                    systemKey = 'mpesa-review';
                }
                else if (/overtime/i.test(rawName) || /mo-overtime/i.test(rawId)) {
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
                const frequency = stringValue(item.frequency, fallback?.frequency || 'daily');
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
        shopFloorReportingStartDate: (0, shopFloorReporting_1.normalizeShopFloorReportingStartDate)(stringValue(raw.shopFloorReportingStartDate, defaults.shopFloorReportingStartDate)),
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
function buildStoredMailConfig(mail) {
    return {
        ...mail,
        accounts: mail.accounts.map((account) => ({
            label: account.label,
            username: account.username,
            fromEmail: account.fromEmail,
            fromName: account.fromName,
            enabled: account.enabled,
            passwordEncrypted: account.password ? (0, crypto_2.encryptSecret)(account.password) : '',
        })),
    };
}
function defaultPayrollBridgeConfig() {
    return {
        url: env_1.env.PAYROLL_BRIDGE_URL || '',
        token: env_1.env.PAYROLL_BRIDGE_TOKEN || '',
        source: env_1.env.PAYROLL_ADVANCE_SOURCE || 'app.urbanvibeinteriordesign.co.ke',
        autoCreatePayRun: booleanValue(env_1.env.PAYROLL_AUTO_CREATE_PAYRUN, false),
        salaryStructure: env_1.env.PAYROLL_SALARY_STRUCTURE || 'All',
        payRunNameTemplate: env_1.env.PAYROLL_PAY_RUN_NAME_TEMPLATE || '{monthName} {year}',
    };
}
function decryptPayrollBridgeToken(encrypted) {
    if (!encrypted) {
        return '';
    }
    try {
        return (0, crypto_2.decryptSecret)(encrypted);
    }
    catch (error) {
        console.warn('[settings] Stored payroll bridge token could not be decrypted. Re-save Payroll Bridge settings using the current APP_ENCRYPTION_KEY.', error instanceof Error ? error.message : error);
        return '';
    }
}
function readPayrollBridgeConfig(payrollBridgeConfigJson) {
    const defaults = defaultPayrollBridgeConfig();
    const raw = (0, helpers_1.safeJsonParse)(payrollBridgeConfigJson, {});
    const encryptedToken = stringValue(raw.tokenEncrypted, '');
    const hasStoredToken = Object.prototype.hasOwnProperty.call(raw, 'tokenEncrypted') ||
        Object.prototype.hasOwnProperty.call(raw, 'token');
    const plainToken = hasStoredToken ? stringValue(raw.token, '') : defaults.token;
    return {
        url: stringValue(raw.url, defaults.url).trim(),
        token: encryptedToken ? decryptPayrollBridgeToken(encryptedToken) : plainToken,
        source: stringValue(raw.source, defaults.source).trim() || defaults.source,
        autoCreatePayRun: booleanValue(raw.autoCreatePayRun, defaults.autoCreatePayRun),
        salaryStructure: stringValue(raw.salaryStructure, defaults.salaryStructure).trim() || 'All',
        payRunNameTemplate: stringValue(raw.payRunNameTemplate, defaults.payRunNameTemplate).trim() ||
            '{monthName} {year}',
    };
}
function buildStoredPayrollBridgeConfig(payrollBridge) {
    return {
        url: payrollBridge.url,
        source: payrollBridge.source,
        autoCreatePayRun: payrollBridge.autoCreatePayRun,
        salaryStructure: payrollBridge.salaryStructure,
        payRunNameTemplate: payrollBridge.payRunNameTemplate,
        tokenEncrypted: payrollBridge.token ? (0, crypto_2.encryptSecret)(payrollBridge.token) : '',
    };
}
async function getSettings() {
    const row = await getSettingsRow();
    const rawFieldMappings = (0, helpers_1.safeJsonParse)(row.field_mapping_json, {});
    const fieldMappings = {
        ...(0, helpers_1.createEmptyFieldMappings)(),
        ...rawFieldMappings,
        logField: rawFieldMappings.logField ?? rawFieldMappings.processingLogField ?? '',
        processedAtField: rawFieldMappings.processedAtField ?? rawFieldMappings.lastProcessedAtField ?? '',
        attachmentNameField: rawFieldMappings.attachmentNameField ?? rawFieldMappings.lastAttachmentNameField ?? '',
        signatureField: rawFieldMappings.signatureField ?? '',
    };
    const parser = {
        ...helpers_1.DEFAULT_PARSER_CONFIG,
        ...(0, helpers_1.safeJsonParse)(row.parser_config_json, {}),
    };
    const rawAi = (0, helpers_1.safeJsonParse)(row.ai_config_json, {});
    const encryptedKeysPayload = (0, helpers_1.safeJsonParse)(rawAi.apiKeysEncryptedJson, {});
    const encryptedApiKeys = (encryptedKeysPayload.providers || encryptedKeysPayload);
    const encryptedNvidiaModelKeys = (encryptedKeysPayload.nvidiaModels || {});
    const geminiOAuth = buildGeminiOAuthStatus(rawAi, encryptedKeysPayload);
    const rawAiOcr = (rawAi.ocr || {});
    const aiApiKeys = { ...helpers_1.DEFAULT_AI_EXTRACTION_CONFIG.apiKeys };
    Object.keys(aiApiKeys).forEach((key) => {
        const encrypted = encryptedApiKeys[key];
        if (!encrypted) {
            aiApiKeys[key] = '';
            return;
        }
        try {
            aiApiKeys[key] = (0, crypto_2.decryptSecret)(encrypted);
        }
        catch (error) {
            console.warn(`[settings] Stored ${key} AI API key could not be decrypted. Re-save AI settings using the current APP_ENCRYPTION_KEY.`, error instanceof Error ? error.message : error);
            aiApiKeys[key] = '';
        }
    });
    const nvidiaModelKeys = {};
    for (const [model, encrypted] of Object.entries(encryptedNvidiaModelKeys)) {
        if (!encrypted)
            continue;
        try {
            nvidiaModelKeys[model] = (0, crypto_2.decryptSecret)(encrypted);
        }
        catch (error) {
            console.warn(`[settings] Stored NVIDIA model API key for ${model} could not be decrypted.`, error instanceof Error ? error.message : error);
        }
    }
    let aiOcrApiKey = '';
    if (rawAiOcr.apiKeyEncrypted) {
        try {
            aiOcrApiKey = (0, crypto_2.decryptSecret)(rawAiOcr.apiKeyEncrypted);
        }
        catch (error) {
            console.warn('[settings] Stored NVIDIA OCR API key could not be decrypted. Re-save OCR settings using the current APP_ENCRYPTION_KEY.', error instanceof Error ? error.message : error);
        }
    }
    const ai = {
        ...helpers_1.DEFAULT_AI_EXTRACTION_CONFIG,
        ...rawAi,
        enabled: Boolean(rawAi.enabled),
        provider: rawAi.provider || helpers_1.DEFAULT_AI_EXTRACTION_CONFIG.provider,
        confidenceThreshold: Number(rawAi.confidenceThreshold || helpers_1.DEFAULT_AI_EXTRACTION_CONFIG.confidenceThreshold),
        maxImages: Number(rawAi.maxImages || helpers_1.DEFAULT_AI_EXTRACTION_CONFIG.maxImages),
        apiKeys: aiApiKeys,
        nvidiaModelKeys,
        geminiOAuth,
        ocr: {
            ...helpers_1.DEFAULT_AI_EXTRACTION_CONFIG.ocr,
            ...rawAiOcr,
            enabled: Boolean(rawAiOcr.enabled),
            provider: rawAiOcr.provider || helpers_1.DEFAULT_AI_EXTRACTION_CONFIG.ocr.provider,
            model: String(rawAiOcr.model || helpers_1.DEFAULT_AI_EXTRACTION_CONFIG.ocr.model)
                .replace('nvidia/nemoretriever-ocr-v1', 'nvidia/nemotron-ocr-v2')
                .replace('nvidia/nemotron-ocr-v1', 'nvidia/nemotron-ocr-v2'),
            endpoint: String(rawAiOcr.endpoint || helpers_1.DEFAULT_AI_EXTRACTION_CONFIG.ocr.endpoint)
                .replace('nvidia/nemoretriever-ocr-v1', 'nvidia/nemotron-ocr-v2')
                .replace('nvidia/nemotron-ocr-v1', 'nvidia/nemotron-ocr-v2')
                .replace(/\/v1\/infer$/, ''),
            // The same NVIDIA API key can authorize both invoice AI and OCR.
            // Keep the dedicated OCR key as an override, but do not require users
            // to store an identical NVIDIA key twice.
            apiKey: aiOcrApiKey || aiApiKeys.nvidia,
        },
    };
    const rawScheduler = (0, helpers_1.safeJsonParse)(row.scheduler_config_json, {});
    const scheduler = {
        ...helpers_1.DEFAULT_SCHEDULER_CONFIG,
        ...rawScheduler,
    };
    delete scheduler.poBillScheduler;
    const poBillScheduler = {
        ...helpers_1.DEFAULT_PO_BILL_SCHEDULER_CONFIG,
        ...rawScheduler.poBillScheduler,
    };
    const stock = {
        ...helpers_1.DEFAULT_STOCK_CONFIG,
        ...(0, helpers_1.safeJsonParse)(row.stock_config_json, {}),
    };
    const mail = readMailConfig(row.mail_config_json);
    const payrollBridge = readPayrollBridgeConfig(row.payroll_bridge_config_json);
    let odooApiKey = '';
    let odooShopFloorPassword = '';
    if (row.odoo_api_key_encrypted) {
        try {
            odooApiKey = (0, crypto_2.decryptSecret)(row.odoo_api_key_encrypted);
        }
        catch (error) {
            console.warn('[settings] Stored Odoo API key could not be decrypted. Re-save the Odoo credentials in Settings using the current APP_ENCRYPTION_KEY.', error instanceof Error ? error.message : error);
        }
    }
    if (row.odoo_shop_floor_password_encrypted) {
        try {
            odooShopFloorPassword = (0, crypto_2.decryptSecret)(row.odoo_shop_floor_password_encrypted);
        }
        catch (error) {
            console.warn('[settings] Stored Odoo Shop Floor web password could not be decrypted. Re-save it in Settings using the current APP_ENCRYPTION_KEY.', error instanceof Error ? error.message : error);
        }
    }
    return {
        odoo: {
            baseUrl: row.odoo_base_url || env_1.env.ODOO_BASE_URL || '',
            database: row.odoo_database || env_1.env.ODOO_DATABASE || '',
            username: row.odoo_username || env_1.env.ODOO_USERNAME || '',
            apiKey: odooApiKey || env_1.env.ODOO_API_KEY || '',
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
            intervalMinutes: Number(scheduler.intervalMinutes || helpers_1.DEFAULT_SCHEDULER_CONFIG.intervalMinutes),
            batchSize: Number(scheduler.batchSize || helpers_1.DEFAULT_SCHEDULER_CONFIG.batchSize),
        },
        poBillScheduler: {
            ...poBillScheduler,
            enabled: Boolean(poBillScheduler.enabled),
            useInProcessInterval: Boolean(poBillScheduler.useInProcessInterval),
            intervalMinutes: Number(poBillScheduler.intervalMinutes || helpers_1.DEFAULT_PO_BILL_SCHEDULER_CONFIG.intervalMinutes),
            batchSize: Number(poBillScheduler.batchSize || helpers_1.DEFAULT_PO_BILL_SCHEDULER_CONFIG.batchSize),
            fromDate: String(poBillScheduler.fromDate || helpers_1.DEFAULT_PO_BILL_SCHEDULER_CONFIG.fromDate) === '2026-01-01 00:00:00'
                ? helpers_1.DEFAULT_PO_BILL_SCHEDULER_CONFIG.fromDate
                : String(poBillScheduler.fromDate || helpers_1.DEFAULT_PO_BILL_SCHEDULER_CONFIG.fromDate),
            cronToken: String(poBillScheduler.cronToken || ''),
            maxRetryAttempts: positiveNumberValue(poBillScheduler.maxRetryAttempts, helpers_1.DEFAULT_PO_BILL_SCHEDULER_CONFIG.maxRetryAttempts),
            transientRetryHours: positiveNumberValue(poBillScheduler.transientRetryHours, helpers_1.DEFAULT_PO_BILL_SCHEDULER_CONFIG.transientRetryHours),
            retryBackoffHours: Array.isArray(poBillScheduler.retryBackoffHours)
                ? poBillScheduler.retryBackoffHours.map(Number).filter((value) => Number.isFinite(value) && value > 0)
                : helpers_1.DEFAULT_PO_BILL_SCHEDULER_CONFIG.retryBackoffHours,
            stableSkipRetryDays: Number(poBillScheduler.stableSkipRetryDays) === 14
                ? 0
                : nonNegativeNumberValue(poBillScheduler.stableSkipRetryDays, helpers_1.DEFAULT_PO_BILL_SCHEDULER_CONFIG.stableSkipRetryDays),
        },
        stock: {
            locationId: String(stock.locationId || ''),
            locationName: String(stock.locationName || ''),
            warehouseId: String(stock.warehouseId || ''),
            pickingTypeId: String(stock.pickingTypeId || ''),
            missingSoAlertUserLogin: String(stock.missingSoAlertUserLogin || ''),
            missingComponentAlertUserLogin: String(stock.missingComponentAlertUserLogin || ''),
            boardLogNotificationEmail: (0, helpers_1.normalizeBoardLogRecipients)(String(stock.boardLogNotificationEmail || helpers_1.DEFAULT_STOCK_CONFIG.boardLogNotificationEmail || '')),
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
async function saveSettings(input) {
    const existing = await getSettings();
    const existingRow = await getSettingsRow();
    const existingRawAi = (0, helpers_1.safeJsonParse)(existingRow.ai_config_json, {});
    const existingEncryptedKeysPayload = (0, helpers_1.safeJsonParse)(String(existingRawAi.apiKeysEncryptedJson || ''), {});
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
        ...(0, helpers_1.createEmptyFieldMappings)(),
        ...existing.fieldMappings,
        ...input.fieldMappings,
    };
    const parser = {
        ...existing.parser,
        ...input.parser,
    };
    const submittedAi = input.ai || {};
    const submittedAiKeys = (submittedAi.apiKeys || {});
    const clearAiKeys = (submittedAi.clearApiKeys || {});
    const submittedNvidiaModelKeys = (submittedAi.nvidiaModelKeys || {});
    const clearNvidiaModelKeys = (submittedAi.clearNvidiaModelKeys || {});
    const aiApiKeys = { ...existing.ai.apiKeys };
    Object.keys(aiApiKeys).forEach((key) => {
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
        if (submitted)
            nvidiaModelKeys[model] = submitted;
    }
    const encryptedProviderKeys = Object.keys(aiApiKeys).reduce((accumulator, key) => {
        accumulator[key] = aiApiKeys[key] ? (0, crypto_2.encryptSecret)(aiApiKeys[key]) : '';
        return accumulator;
    }, {});
    const encryptedNvidiaModelKeys = Object.entries(nvidiaModelKeys).reduce((accumulator, [model, key]) => {
        if (key)
            accumulator[model] = (0, crypto_2.encryptSecret)(key);
        return accumulator;
    }, {});
    const encryptedAiPayload = {
        providers: encryptedProviderKeys,
        nvidiaModels: encryptedNvidiaModelKeys,
    };
    const submittedGeminiClientId = String(submittedAi.geminiOAuthClientId || '').trim();
    const submittedGeminiClientSecret = String(submittedAi.geminiOAuthClientSecret || '').trim();
    const nextGeminiClientId = submittedAi.clearGeminiOAuthClientId
        ? ''
        : submittedGeminiClientId || existingGeminiOAuthClient?.clientId || env_1.env.GOOGLE_GEMINI_OAUTH_CLIENT_ID.trim();
    const nextGeminiClientSecret = submittedAi.clearGeminiOAuthClientSecret
        ? ''
        : submittedGeminiClientSecret || existingGeminiOAuthClient?.clientSecret || env_1.env.GOOGLE_GEMINI_OAUTH_CLIENT_SECRET.trim();
    if (nextGeminiClientId || nextGeminiClientSecret) {
        encryptedAiPayload.geminiOAuthClient = (0, crypto_2.encryptSecret)(JSON.stringify({
            clientId: nextGeminiClientId,
            clientSecret: nextGeminiClientSecret,
        }));
    }
    else if (!submittedAi.clearGeminiOAuthClientId &&
        !submittedAi.clearGeminiOAuthClientSecret &&
        typeof existingEncryptedKeysPayload.geminiOAuthClient === 'string' &&
        existingEncryptedKeysPayload.geminiOAuthClient) {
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
            ...(submittedAi.ocr || {}),
            apiKeyEncrypted: (submittedAi.ocr || {}).clearApiKey
                ? ''
                : (submittedAi.ocr || {}).apiKey?.trim()
                    ? (0, crypto_2.encryptSecret)((submittedAi.ocr || {}).apiKey.trim())
                    : existing.ai.ocr.apiKey
                        ? (0, crypto_2.encryptSecret)(existing.ai.ocr.apiKey)
                        : '',
        },
        apiKeysEncryptedJson: JSON.stringify(encryptedAiPayload),
    };
    delete ai.apiKeys;
    delete ai.clearApiKeys;
    delete ai.geminiOAuthClientId;
    delete ai.geminiOAuthClientSecret;
    delete ai.clearGeminiOAuthClientId;
    delete ai.clearGeminiOAuthClientSecret;
    delete ai.nvidiaModelKeys;
    delete ai.clearNvidiaModelKeys;
    delete ai.ocr.apiKey;
    delete ai.ocr.clearApiKey;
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
        boardLogNotificationEmail: (0, helpers_1.normalizeBoardLogRecipients)(String(input.stock?.boardLogNotificationEmail ?? existing.stock.boardLogNotificationEmail ?? '')),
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
        await (0, db_1.execute)(`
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
      `, [
            input.baseUrl,
            input.database,
            input.username,
            (0, crypto_2.encryptSecret)(nextApiKey),
            nextShopFloorPassword ? (0, crypto_2.encryptSecret)(nextShopFloorPassword) : '',
            JSON.stringify(fieldMappings),
            JSON.stringify(parser),
            JSON.stringify(ai),
            JSON.stringify(scheduler),
            JSON.stringify(stock),
            JSON.stringify(buildStoredMailConfig(mail)),
            JSON.stringify(buildStoredPayrollBridgeConfig(payrollBridge)),
        ]);
    }
    catch (_err) {
        await (0, db_1.execute)(`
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
      `, [
            input.baseUrl,
            input.database,
            input.username,
            (0, crypto_2.encryptSecret)(nextApiKey),
            JSON.stringify(fieldMappings),
            JSON.stringify(parser),
            JSON.stringify(ai),
            JSON.stringify(scheduler),
            JSON.stringify(stock),
            JSON.stringify(buildStoredMailConfig(mail)),
            JSON.stringify(buildStoredPayrollBridgeConfig(payrollBridge)),
        ]);
    }
    return getSettings();
}
async function getGeminiOAuthCredentials() {
    const row = await getSettingsRow();
    const rawAi = (0, helpers_1.safeJsonParse)(row.ai_config_json, {});
    const encryptedKeysPayload = (0, helpers_1.safeJsonParse)(String(rawAi.apiKeysEncryptedJson || ''), {});
    return readStoredGeminiOAuthCredentials(encryptedKeysPayload);
}
async function getGeminiOAuthClientConfig() {
    const row = await getSettingsRow();
    const rawAi = (0, helpers_1.safeJsonParse)(row.ai_config_json, {});
    const encryptedKeysPayload = (0, helpers_1.safeJsonParse)(String(rawAi.apiKeysEncryptedJson || ''), {});
    return readStoredGeminiOAuthClient(encryptedKeysPayload);
}
async function saveGeminiOAuthCredentials(input) {
    const row = await getSettingsRow();
    const rawAi = (0, helpers_1.safeJsonParse)(row.ai_config_json, {});
    const encryptedKeysPayload = (0, helpers_1.safeJsonParse)(String(rawAi.apiKeysEncryptedJson || ''), {});
    const credentials = {
        refreshToken: input.refreshToken,
        accessToken: input.accessToken,
        accessTokenExpiresAt: input.accessTokenExpiresAt,
        email: input.email,
        scopes: input.scopes,
        connectedAt: new Date().toISOString(),
    };
    encryptedKeysPayload.geminiOAuth = (0, crypto_2.encryptSecret)(JSON.stringify(credentials));
    rawAi.apiKeysEncryptedJson = JSON.stringify(encryptedKeysPayload);
    rawAi.geminiOAuth = {
        connected: true,
        email: input.email,
        projectId: input.projectId,
        connectedAt: credentials.connectedAt,
        clientId: readStoredGeminiOAuthClient(encryptedKeysPayload)?.clientId || '',
        hasClientSecret: Boolean(readStoredGeminiOAuthClient(encryptedKeysPayload)?.clientSecret),
    };
    await (0, db_1.execute)('UPDATE settings SET ai_config_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1', [JSON.stringify(rawAi)]);
}
async function updateGeminiOAuthAccessToken(input) {
    const credentials = await getGeminiOAuthCredentials();
    if (!credentials) {
        throw new Error('Google Gemini is not connected.');
    }
    const row = await getSettingsRow();
    const rawAi = (0, helpers_1.safeJsonParse)(row.ai_config_json, {});
    const encryptedKeysPayload = (0, helpers_1.safeJsonParse)(String(rawAi.apiKeysEncryptedJson || ''), {});
    encryptedKeysPayload.geminiOAuth = (0, crypto_2.encryptSecret)(JSON.stringify({
        ...credentials,
        accessToken: input.accessToken,
        accessTokenExpiresAt: input.accessTokenExpiresAt,
    }));
    rawAi.apiKeysEncryptedJson = JSON.stringify(encryptedKeysPayload);
    await (0, db_1.execute)('UPDATE settings SET ai_config_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1', [JSON.stringify(rawAi)]);
}
async function clearGeminiOAuthCredentials() {
    const row = await getSettingsRow();
    const rawAi = (0, helpers_1.safeJsonParse)(row.ai_config_json, {});
    const encryptedKeysPayload = (0, helpers_1.safeJsonParse)(String(rawAi.apiKeysEncryptedJson || ''), {});
    delete encryptedKeysPayload.geminiOAuth;
    rawAi.apiKeysEncryptedJson = JSON.stringify(encryptedKeysPayload);
    const currentStatus = (rawAi.geminiOAuth || {});
    const client = readStoredGeminiOAuthClient(encryptedKeysPayload);
    rawAi.geminiOAuth = {
        connected: false,
        email: '',
        projectId: String(currentStatus.projectId || env_1.env.GOOGLE_GEMINI_PROJECT_ID || ''),
        connectedAt: null,
        clientId: client?.clientId || String(currentStatus.clientId || ''),
        hasClientSecret: Boolean(client?.clientSecret),
    };
    await (0, db_1.execute)('UPDATE settings SET ai_config_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1', [JSON.stringify(rawAi)]);
}
async function getCachedModelFields(modelName) {
    const row = await (0, db_1.queryOne)(`
      SELECT model_name, fields_json, fetched_at
      FROM odoo_model_fields_cache
      WHERE model_name = ?
    `, [modelName]);
    if (!row) {
        return {
            modelName,
            fields: [],
            fetchedAt: null,
        };
    }
    return {
        modelName: row.model_name,
        fields: (0, helpers_1.safeJsonParse)(row.fields_json, []),
        fetchedAt: row.fetched_at,
    };
}
async function saveCachedModelFields(modelName, fields) {
    const dialect = (0, db_1.getDatabaseDialect)();
    if (dialect === 'mysql') {
        await (0, db_1.execute)(`
        INSERT INTO odoo_model_fields_cache (model_name, fields_json, fetched_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON DUPLICATE KEY UPDATE
          fields_json = VALUES(fields_json),
          fetched_at = CURRENT_TIMESTAMP
      `, [modelName, JSON.stringify(fields)]);
    }
    else {
        await (0, db_1.execute)(`
        INSERT INTO odoo_model_fields_cache (model_name, fields_json, fetched_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(model_name) DO UPDATE SET
          fields_json = excluded.fields_json,
          fetched_at = CURRENT_TIMESTAMP
      `, [modelName, JSON.stringify(fields)]);
    }
    return getCachedModelFields(modelName);
}
async function clearCachedModelFields() {
    const result = await (0, db_1.execute)('DELETE FROM odoo_model_fields_cache');
    return result.affectedRows;
}
function mapSchedulerRun(row) {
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
        context: (0, helpers_1.safeJsonParse)(row.context_json, {}),
    };
}
async function insertSchedulerRun(entry) {
    const id = (0, uuid_1.v4)();
    const now = (0, dateTime_1.appDateTime)();
    await (0, db_1.execute)(`
      INSERT INTO scheduler_runs (
        id, status, trigger_source, started_at, finished_at, scanned_count, processed_count, skipped_count, failed_count, summary, error_message, context_json
      )
      VALUES (?, ?, ?, ?, CASE WHEN ? = 1 THEN ? ELSE NULL END, ?, ?, ?, ?, ?, ?, ?)
    `, [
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
    ]);
    return getSchedulerRunById(id);
}
async function updateSchedulerRun(id, patch) {
    const current = await getSchedulerRunById(id);
    const now = (0, dateTime_1.appDateTime)();
    await (0, db_1.execute)(`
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
    `, [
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
    ]);
    return getSchedulerRunById(id);
}
async function getSchedulerRunById(id) {
    const row = await (0, db_1.queryOne)(`
      SELECT
        id, status, trigger_source, started_at, finished_at,
        scanned_count, processed_count, skipped_count, failed_count,
        summary, error_message, context_json
      FROM scheduler_runs
      WHERE id = ?
    `, [id]);
    if (!row) {
        throw new Error(`Scheduler run ${id} was not found.`);
    }
    return mapSchedulerRun(row);
}
async function getRecentSchedulerRuns(limit = 10) {
    const rows = await (0, db_1.queryAll)(`
      SELECT
        id, status, trigger_source, started_at, finished_at,
        scanned_count, processed_count, skipped_count, failed_count,
        summary, error_message, context_json
      FROM scheduler_runs
      ORDER BY started_at DESC, id DESC
      LIMIT ?
    `, [limit]);
    return rows.map(mapSchedulerRun);
}
async function getRecentDashboardSchedulerRuns(limit = 10) {
    const fetchLimit = Math.max(limit * 4, 40);
    const allRecent = await getRecentSchedulerRuns(fetchLimit);
    const activeOrSubstantive = [];
    const skippedFallback = [];
    for (const run of allRecent) {
        const isThrottleOrWindowSkip = run.status === 'skipped' &&
            run.scannedCount === 0 &&
            /skipped to avoid bulk odoo calls|skipped outside allowed time window|is disabled/i.test(String(run.summary || ''));
        if (!isThrottleOrWindowSkip) {
            activeOrSubstantive.push(run);
        }
        else {
            skippedFallback.push(run);
        }
    }
    return [...activeOrSubstantive, ...skippedFallback].slice(0, limit);
}
function formatDbDateString(val) {
    if (!val)
        return null;
    if (val instanceof Date) {
        if (!Number.isFinite(val.getTime()))
            return null;
        const pad = (n) => String(n).padStart(2, '0');
        return `${val.getFullYear()}-${pad(val.getMonth() + 1)}-${pad(val.getDate())} ${pad(val.getHours())}:${pad(val.getMinutes())}:${pad(val.getSeconds())}`;
    }
    if (typeof val === 'string' && val.trim())
        return val.trim();
    return null;
}
function mapSchedulerRuntimeState(row) {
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
async function getSchedulerRuntimeState() {
    const row = await (0, db_1.queryOne)(`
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
    `);
    if (!row) {
        throw new Error('Scheduler runtime state row is missing.');
    }
    return mapSchedulerRuntimeState(row);
}
function parseAppTimestampMs(value) {
    if (!value)
        return 0;
    if (value instanceof Date) {
        const pad = (n) => String(n).padStart(2, '0');
        const wallClock = `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}+03:00`;
        const parsedWall = Date.parse(wallClock);
        return Number.isFinite(parsedWall) ? parsedWall : value.getTime();
    }
    const trimmed = String(value).trim();
    if (!trimmed)
        return 0;
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)) {
        const parsedEat = Date.parse(`${trimmed.replace(' ', 'T')}+03:00`);
        if (Number.isFinite(parsedEat))
            return parsedEat;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
}
async function acquireSchedulerRunLock(runId) {
    const current = await getSchedulerRuntimeState();
    const acquiredAt = parseAppTimestampMs(current.lockAcquiredAt);
    const isStale = !acquiredAt || acquiredAt < Date.now() - getSchedulerLockStaleMs();
    if (current.lockRunId && !isStale) {
        return false;
    }
    const now = (0, dateTime_1.appDateTime)();
    if (current.lockRunId && isStale) {
        await (0, db_1.execute)(`
        UPDATE scheduler_runtime_state
        SET
          lock_run_id = NULL,
          lock_acquired_at = NULL,
          stop_requested_at = NULL,
          updated_at = ?
        WHERE id = 1
      `, [now]);
    }
    const result = await (0, db_1.execute)(`
      UPDATE scheduler_runtime_state
      SET
        lock_run_id = ?,
        lock_acquired_at = ?,
        stop_requested_at = NULL,
        updated_at = ?
      WHERE id = 1
        AND (lock_run_id IS NULL OR lock_run_id = ? OR lock_acquired_at IS NULL)
    `, [runId, now, now, runId]);
    return result.affectedRows > 0;
}
async function markOrphanedStartedRunsAsFailed() {
    const staleMinutes = getSchedulerLockStaleMinutes();
    const staleMs = getSchedulerLockStaleMs();
    const maxRunMs = getSchedulerMaxRunDurationMs();
    const staleCutoff = (0, dateTime_1.appDateTimeFromNow)(-staleMs);
    const currentRuntime = await getSchedulerRuntimeState();
    const startedRuns = await (0, db_1.queryAll)(`
      SELECT id, started_at, context_json
      FROM scheduler_runs
      WHERE status = 'started'
    `);
    const nowMs = Date.now();
    const staleThresholdMs = nowMs - staleMs;
    const maxRunThresholdMs = nowMs - maxRunMs;
    const lockAcquiredMs = parseAppTimestampMs(currentRuntime.lockAcquiredAt);
    const activeLockHeartbeatFresh = Boolean(currentRuntime.lockRunId && lockAcquiredMs > 0 && lockAcquiredMs > staleThresholdMs);
    const orphanedRuns = [];
    for (const row of startedRuns) {
        const startedMs = parseAppTimestampMs(row.started_at);
        const exceededMaxDuration = startedMs > 0 && startedMs <= maxRunThresholdMs;
        if (currentRuntime.lockRunId === row.id) {
            if (exceededMaxDuration) {
                orphanedRuns.push({
                    row,
                    reasonLabel: `exceeded ${SCHEDULER_MAX_RUN_DURATION_MINUTES}-minute maximum runtime`,
                });
            }
            else if (!activeLockHeartbeatFresh) {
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
    const now = (0, dateTime_1.appDateTime)();
    for (const { row: orphan, reasonLabel } of orphanedRuns) {
        let context = {};
        try {
            context = orphan.context_json ? JSON.parse(orphan.context_json) : {};
        }
        catch {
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
        await (0, db_1.execute)(`
        UPDATE scheduler_runs
        SET
          status = 'failed',
          summary = ?,
          error_message = ?,
          finished_at = ?
        WHERE id = ? AND status = 'started'
      `, [summary, summary, now, orphan.id]);
    }
}
async function clearStaleSchedulerRunLock() {
    const current = await getSchedulerRuntimeState();
    const acquiredAt = parseAppTimestampMs(current.lockAcquiredAt);
    let activeRunStartedAt = 0;
    if (!current.lockRunId) {
        await markOrphanedStartedRunsAsFailed();
        return null;
    }
    const activeRun = await (0, db_1.queryOne)(`
      SELECT id, status, started_at, finished_at, context_json
      FROM scheduler_runs
      WHERE id = ?
    `, [current.lockRunId]);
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
    const now = (0, dateTime_1.appDateTime)();
    if (activeRun && activeRun.status === 'started') {
        let context = {};
        try {
            context = activeRun.context_json ? JSON.parse(activeRun.context_json) : {};
        }
        catch {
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
        await (0, db_1.execute)(`
        UPDATE scheduler_runs
        SET
          status = 'failed',
          summary = ?,
          error_message = ?,
          finished_at = ?
        WHERE id = ? AND status = 'started'
      `, [summary, summary, now, activeRun.id]);
    }
    await (0, db_1.execute)(`
      UPDATE scheduler_runtime_state
      SET
        lock_run_id = NULL,
        lock_acquired_at = NULL,
        stop_requested_at = NULL,
        updated_at = ?
      WHERE id = 1 AND lock_run_id = ?
    `, [now, current.lockRunId]);
    await markOrphanedStartedRunsAsFailed();
    return current;
}
async function touchSchedulerRunLock(runId) {
    const now = (0, dateTime_1.appDateTime)();
    await (0, db_1.execute)(`
      UPDATE scheduler_runtime_state
      SET
        lock_acquired_at = ?,
        updated_at = ?
      WHERE id = 1 AND lock_run_id = ?
    `, [now, now, runId]);
}
async function releaseSchedulerRunLock(runId) {
    const now = (0, dateTime_1.appDateTime)();
    await (0, db_1.execute)(`
      UPDATE scheduler_runtime_state
      SET
        lock_run_id = NULL,
        lock_acquired_at = NULL,
        stop_requested_at = NULL,
        updated_at = ?
      WHERE id = 1 AND lock_run_id = ?
    `, [now, runId]);
}
async function requestSchedulerStop(runId) {
    if (!runId) {
        return false;
    }
    const now = (0, dateTime_1.appDateTime)();
    const result = await (0, db_1.execute)(`
      UPDATE scheduler_runtime_state
      SET
        stop_requested_at = ?,
        updated_at = ?
      WHERE id = 1 AND lock_run_id = ?
    `, [now, now, runId]);
    return result.affectedRows > 0;
}
async function markSchedulerRunSucceeded(runId, checkpointAt) {
    const now = (0, dateTime_1.appDateTime)();
    await (0, db_1.execute)(`
      UPDATE scheduler_runtime_state
      SET
        last_successful_run_id = ?,
        last_successful_finished_at = ?,
        last_checkpoint_at = COALESCE(?, last_checkpoint_at),
        last_error_run_id = NULL,
        last_error_message = NULL,
        updated_at = ?
      WHERE id = 1
    `, [runId, now, checkpointAt, now]);
}
async function markSchedulerRunFailed(runId, message) {
    const now = (0, dateTime_1.appDateTime)();
    await (0, db_1.execute)(`
      UPDATE scheduler_runtime_state
      SET
        last_error_run_id = ?,
        last_error_message = ?,
        updated_at = ?
      WHERE id = 1
    `, [runId, message, now]);
}
async function updateConnectionStatus(status, message, version = null) {
    await (0, db_1.execute)(`
      UPDATE settings
      SET
        connection_status = ?,
        connection_checked_at = CURRENT_TIMESTAMP,
        connection_message = ?,
        connection_version = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = 1
    `, [status, message, version]);
}
function mapMpesaBatchRow(row) {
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
        warnings: (0, helpers_1.safeJsonParse)(row.warnings_json, []),
        rawTextPreview: row.raw_text_preview || '',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}
function mapMpesaExtractionJobRow(row) {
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
function mapInvoiceExtractionJobRow(row) {
    return {
        id: row.id,
        status: row.status,
        originalFilename: row.original_filename,
        storedFilename: row.stored_filename,
        preferredOcr: row.preferred_ocr,
        stage: row.stage,
        progress: Number(row.progress || 0),
        result: row.result_json ? (0, helpers_1.safeJsonParse)(row.result_json, null) : null,
        errorMessage: row.error_message,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        retryCount: Number(row.retry_count || 0),
        nextRetryAt: row.next_retry_at,
    };
}
function mapPoBillManualJobRow(row) {
    return {
        id: row.id,
        attachmentId: Number(row.attachment_id),
        purchaseOrderSearch: row.purchase_order_search || '',
        mode: row.mode,
        status: row.status,
        result: row.result_json ? (0, helpers_1.safeJsonParse)(row.result_json, null) : null,
        errorMessage: row.error_message,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        startedAt: row.started_at,
        completedAt: row.completed_at,
    };
}
function mapShopFloorValidationJobRow(row) {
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
function mapMpesaTransactionRow(row) {
    const parseNullableNumber = (value) => {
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
        candidates: (0, helpers_1.safeJsonParse)(row.candidates_json, []),
        raw: (0, helpers_1.safeJsonParse)(row.raw_json, {}),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}
function mapMpesaTransactionExplorerRow(row) {
    const transaction = mapMpesaTransactionRow(row);
    return {
        ...transaction,
        effectiveCategory: row.effective_category || transaction.userCategory || transaction.transactionType || 'unknown',
        batchOriginalFilename: row.batch_original_filename,
        batchStoredFilename: row.batch_stored_filename,
        batchCreatedAt: row.batch_created_at,
    };
}
function normalizeMpesaDateKey(value) {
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
        const monthIndex = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(textDateMatch[1].toLowerCase());
        if (monthIndex >= 0) {
            return `${textDateMatch[3]}-${String(monthIndex + 1).padStart(2, '0')}-${textDateMatch[2].padStart(2, '0')}`;
        }
    }
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
        return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
    }
    return raw.toLowerCase();
}
function normalizeMpesaTimeKey(value) {
    const match = String(value || '').match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/);
    if (!match) {
        return '';
    }
    return `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
}
function normalizeMpesaAmountKey(value) {
    if (value === null || value === undefined) {
        return '';
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed.toFixed(2) : '';
}
function mpesaRetryMergeKey(transaction) {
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
function mergeMpesaRetriedTransactions(newTransactions, existingTransactions) {
    const existingByKey = new Map();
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
        const shouldPreserveMatch = existing.matchedPoId !== null &&
            existing.matchedPoId !== undefined &&
            (!isIncomingReceipt || existingReceivableMatch);
        return {
            ...transaction,
            matchedPoId: shouldPreserveMatch ? existing.matchedPoId : transaction.matchedPoId,
            matchedPoName: shouldPreserveMatch ? existing.matchedPoName : transaction.matchedPoName,
            matchConfidence: shouldPreserveMatch ? existing.matchConfidence : transaction.matchConfidence,
            userCategory: existingCategory && existingCategory !== existing.transactionType ? existingCategory : transaction.userCategory,
            userSupplier: existingSupplier && existingSupplier !== String(existing.counterparty || '').trim()
                ? existingSupplier
                : transaction.userSupplier,
            reviewStatus: existing.reviewStatus !== 'new' && (!isIncomingReceipt || existing.reviewStatus !== 'verified' || shouldPreserveMatch)
                ? existing.reviewStatus
                : transaction.reviewStatus,
            notes: existing.notes || transaction.notes,
        };
    });
}
async function createMpesaStatementBatch(input) {
    const id = (0, uuid_1.v4)();
    const safeWarnings = Array.isArray(input.warnings) ? input.warnings : [];
    const safeRawTextPreview = String(input.rawTextPreview || '');
    const safeTransactions = Array.isArray(input.transactions) ? input.transactions : [];
    const matchedCount = safeTransactions.filter((transaction) => Boolean(transaction && transaction.matchedPoId)).length;
    await (0, db_1.execute)(`
      INSERT INTO mpesa_statement_batches (
        id, original_filename, stored_filename, status, transaction_count, matched_count,
        warning_count, warnings_json, raw_text_preview
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        id,
        input.originalFilename,
        input.storedFilename,
        input.status,
        safeTransactions.length,
        matchedCount,
        safeWarnings.length,
        JSON.stringify(safeWarnings),
        safeRawTextPreview,
    ]);
    for (const transaction of input.transactions) {
        await (0, db_1.execute)(`
        INSERT INTO mpesa_transactions (
          id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
          paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
          transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
          user_supplier, review_status, notes, ai_notes, candidates_json, raw_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
            (0, uuid_1.v4)(),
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
        ]);
    }
    return getMpesaStatementBatchById(id);
}
async function replaceMpesaStatementBatchExtraction(id, input) {
    await getMpesaStatementBatchById(id);
    const existingTransactions = await getMpesaTransactionsByBatchId(id);
    const mergedTransactions = mergeMpesaRetriedTransactions(input.transactions, existingTransactions);
    const matchedCount = mergedTransactions.filter((transaction) => Boolean(transaction.matchedPoId)).length;
    await (0, db_1.execute)(`
      DELETE FROM mpesa_transactions
      WHERE batch_id = ?
    `, [id]);
    await (0, db_1.execute)(`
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
    `, [
        input.status,
        mergedTransactions.length,
        matchedCount,
        input.warnings.length,
        JSON.stringify(input.warnings),
        input.rawTextPreview,
        input.originalFilename || null,
        input.storedFilename || null,
        id,
    ]);
    for (const transaction of mergedTransactions) {
        await (0, db_1.execute)(`
        INSERT INTO mpesa_transactions (
          id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
          paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
          transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
          user_supplier, review_status, notes, ai_notes, candidates_json, raw_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
            (0, uuid_1.v4)(),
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
        ]);
    }
    return getMpesaStatementBatchById(id);
}
async function getRecentMpesaStatementBatches(limit = 12) {
    const rows = await (0, db_1.queryAll)(`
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
    `, [limit]);
    return rows.map(mapMpesaBatchRow);
}
async function getMpesaStatementBatchesWithOpenReviewCounts() {
    const rows = await (0, db_1.queryAll)(`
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
    `);
    return rows.map(mapMpesaBatchRow);
}
async function hasMpesaStatementUploadedSince(since) {
    const row = await (0, db_1.queryOne)(`SELECT id FROM mpesa_statement_batches WHERE created_at >= ? ORDER BY created_at DESC LIMIT 1`, [since]);
    return Boolean(row);
}
async function hasMpesaReviewNotificationSince(since) {
    const row = await (0, db_1.queryOne)(`
      SELECT id
      FROM logs
      WHERE message = 'M-Pesa review notification sent'
        AND created_at >= ?
      ORDER BY created_at DESC
      LIMIT 1
    `, [since]);
    return Boolean(row);
}
async function getMpesaStatementBatchById(id) {
    const row = await (0, db_1.queryOne)(`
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
    `, [id]);
    if (!row) {
        throw new Error(`M-Pesa statement batch ${id} was not found.`);
    }
    return mapMpesaBatchRow(row);
}
async function markMpesaStatementBatchProcessing(id) {
    await (0, db_1.execute)(`UPDATE mpesa_statement_batches SET status = 'processing', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [id]);
}
async function markMpesaStatementBatchExtractionFailed(id, message) {
    await (0, db_1.execute)(`
      UPDATE mpesa_statement_batches
      SET status = 'failed', warning_count = 1, warnings_json = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `, [JSON.stringify([message]), id]);
}
async function createMpesaExtractionJob(input) {
    const id = (0, uuid_1.v4)();
    await (0, db_1.execute)(`
      INSERT INTO mpesa_extraction_jobs (
        id, batch_id, job_type, status, original_filename, stored_filename, previous_stored_filename
      ) VALUES (?, ?, ?, 'pending', ?, ?, ?)
    `, [
        id,
        input.batchId,
        input.jobType,
        input.originalFilename,
        input.storedFilename,
        input.previousStoredFilename || null,
    ]);
    return getMpesaExtractionJobById(id);
}
async function getMpesaExtractionJobById(id) {
    const row = await (0, db_1.queryOne)(`
      SELECT id, batch_id, job_type, status, original_filename, stored_filename,
        previous_stored_filename, error_message, transaction_count, created_at,
        updated_at, started_at, completed_at, retry_count, next_retry_at
      FROM mpesa_extraction_jobs
      WHERE id = ?
    `, [id]);
    if (!row) {
        throw new Error(`M-Pesa extraction job ${id} was not found.`);
    }
    return mapMpesaExtractionJobRow(row);
}
async function claimNextMpesaExtractionJob() {
    const candidate = await (0, db_1.queryOne)(`
      SELECT id
      FROM mpesa_extraction_jobs
      WHERE status = 'pending'
        AND (next_retry_at IS NULL OR next_retry_at <= CURRENT_TIMESTAMP)
      ORDER BY created_at ASC, id ASC
      LIMIT 1
    `);
    if (!candidate) {
        return null;
    }
    const result = await (0, db_1.execute)(`
      UPDATE mpesa_extraction_jobs
      SET status = 'running', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'pending'
    `, [candidate.id]);
    return result.affectedRows > 0 ? getMpesaExtractionJobById(candidate.id) : null;
}
async function completeMpesaExtractionJob(input) {
    await (0, db_1.execute)(`
      UPDATE mpesa_extraction_jobs
      SET status = ?, transaction_count = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP, next_retry_at = NULL
      WHERE id = ?
    `, [input.status, input.transactionCount ?? null, input.errorMessage || null, input.id]);
}
async function createInvoiceExtractionJob(input) {
    const id = (0, uuid_1.v4)();
    await (0, db_1.execute)(`
      INSERT INTO invoice_extraction_jobs (
        id, status, original_filename, stored_filename, preferred_ocr, stage, progress
      ) VALUES (?, 'pending', ?, ?, ?, 'queued', 0)
    `, [id, input.originalFilename, input.storedFilename, input.preferredOcr]);
    return getInvoiceExtractionJobById(id);
}
async function getInvoiceExtractionJobById(id) {
    const row = await (0, db_1.queryOne)(`
      SELECT id, status, original_filename, stored_filename, preferred_ocr, stage, progress,
        result_json, error_message, created_at, updated_at, started_at, completed_at, retry_count, next_retry_at
      FROM invoice_extraction_jobs
      WHERE id = ?
    `, [id]);
    if (!row) {
        throw new Error(`Invoice extraction job ${id} was not found.`);
    }
    return mapInvoiceExtractionJobRow(row);
}
async function claimNextInvoiceExtractionJob() {
    const candidate = await (0, db_1.queryOne)(`
      SELECT id FROM invoice_extraction_jobs
      WHERE status = 'pending'
        AND (next_retry_at IS NULL OR next_retry_at <= CURRENT_TIMESTAMP)
      ORDER BY created_at ASC, id ASC
      LIMIT 1
    `);
    if (!candidate)
        return null;
    const result = await (0, db_1.execute)(`
      UPDATE invoice_extraction_jobs
      SET status = 'running', stage = 'starting', progress = 5,
        started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'pending'
    `, [candidate.id]);
    return result.affectedRows > 0 ? getInvoiceExtractionJobById(candidate.id) : null;
}
async function updateInvoiceExtractionJobProgress(input) {
    await (0, db_1.execute)(`
      UPDATE invoice_extraction_jobs
      SET stage = ?, progress = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'running'
    `, [input.stage, Math.max(0, Math.min(99, Math.round(input.progress))), input.id]);
}
async function completeInvoiceExtractionJob(input) {
    await (0, db_1.execute)(`
      UPDATE invoice_extraction_jobs
      SET status = ?, stage = ?, progress = ?, result_json = ?, error_message = ?,
        completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP, next_retry_at = NULL
      WHERE id = ?
    `, [
        input.status,
        input.status === 'completed' ? 'completed' : 'failed',
        input.status === 'completed' ? 100 : 0,
        input.result ? JSON.stringify(input.result) : null,
        input.errorMessage || null,
        input.id,
    ]);
}
function retryAtSql() {
    return (0, db_1.getDatabaseDialect)() === 'mysql'
        ? 'DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ? MINUTE)'
        : "datetime(CURRENT_TIMESTAMP, '+' || ? || ' minutes')";
}
async function scheduleMpesaExtractionJobRetry(input) {
    const maxAttempts = Math.max(1, input.maxAttempts || 3);
    const delayMinutes = Math.max(1, input.delayMinutes || 2);
    await (0, db_1.execute)(`UPDATE mpesa_extraction_jobs
     SET status = CASE WHEN retry_count + 1 >= ? THEN 'dead_letter' ELSE 'pending' END,
         retry_count = retry_count + 1,
         next_retry_at = CASE WHEN retry_count + 1 >= ? THEN NULL ELSE ${retryAtSql()} END,
         error_message = ?, started_at = NULL,
         completed_at = CASE WHEN retry_count + 1 >= ? THEN CURRENT_TIMESTAMP ELSE NULL END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`, [maxAttempts, maxAttempts, delayMinutes, input.errorMessage, maxAttempts, input.id]);
}
async function scheduleInvoiceExtractionJobRetry(input) {
    const maxAttempts = Math.max(1, input.maxAttempts || 3);
    const delayMinutes = Math.max(1, input.delayMinutes || 2);
    await (0, db_1.execute)(`UPDATE invoice_extraction_jobs
     SET status = CASE WHEN retry_count + 1 >= ? THEN 'dead_letter' ELSE 'pending' END,
         retry_count = retry_count + 1,
         next_retry_at = CASE WHEN retry_count + 1 >= ? THEN NULL ELSE ${retryAtSql()} END,
         error_message = ?, started_at = NULL,
         completed_at = CASE WHEN retry_count + 1 >= ? THEN CURRENT_TIMESTAMP ELSE NULL END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`, [maxAttempts, maxAttempts, delayMinutes, input.errorMessage, maxAttempts, input.id]);
}
async function getExtractionQueueHealth() {
    const [mpesa, invoice, poBill] = await Promise.all([
        (0, db_1.queryAll)('SELECT status, COUNT(*) AS count FROM mpesa_extraction_jobs GROUP BY status'),
        (0, db_1.queryAll)('SELECT status, COUNT(*) AS count FROM invoice_extraction_jobs GROUP BY status'),
        (0, db_1.queryAll)('SELECT status, COUNT(*) AS count FROM po_bill_manual_jobs GROUP BY status'),
    ]);
    const map = (rows) => Object.fromEntries(rows.map((row) => [row.status, Number(row.count || 0)]));
    return { mpesa: map(mpesa), invoice: map(invoice), poBill: map(poBill) };
}
async function retryMpesaExtractionJob(id) {
    await (0, db_1.execute)(`UPDATE mpesa_extraction_jobs SET status = 'pending', retry_count = 0, next_retry_at = NULL, error_message = NULL, completed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'dead_letter'`, [id]);
}
async function retryInvoiceExtractionJob(id) {
    await (0, db_1.execute)(`UPDATE invoice_extraction_jobs SET status = 'pending', retry_count = 0, next_retry_at = NULL, error_message = NULL, completed_at = NULL, stage = 'queued', progress = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'dead_letter'`, [id]);
}
function staleJobCutoff(minutes) {
    const cutoff = new Date(Date.now() - minutes * 60 * 1000);
    return cutoff.toISOString().slice(0, 19).replace('T', ' ');
}
async function reclaimStaleMpesaExtractionJobs(minutes = 30) {
    await (0, db_1.execute)(`UPDATE mpesa_extraction_jobs SET status = 'pending', started_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE status = 'running' AND updated_at < ?`, [staleJobCutoff(minutes)]);
}
async function touchMpesaExtractionJob(id) {
    await (0, db_1.execute)(`UPDATE mpesa_extraction_jobs SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'`, [id]);
}
async function reclaimStaleInvoiceExtractionJobs(minutes = 30) {
    await (0, db_1.execute)(`UPDATE invoice_extraction_jobs SET status = 'pending', started_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE status = 'running' AND updated_at < ?`, [staleJobCutoff(minutes)]);
}
async function touchInvoiceExtractionJob(id) {
    await (0, db_1.execute)(`UPDATE invoice_extraction_jobs SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'`, [id]);
}
async function createPoBillManualJob(input) {
    const id = (0, uuid_1.v4)();
    await (0, db_1.execute)(`INSERT INTO po_bill_manual_jobs (id, attachment_id, purchase_order_search, mode) VALUES (?, ?, ?, ?)`, [id, input.attachmentId, input.purchaseOrderSearch, input.mode]);
    return getPoBillManualJobById(id);
}
async function getPoBillManualJobById(id) {
    const row = await (0, db_1.queryOne)(`SELECT id, attachment_id, purchase_order_search, mode, status, result_json, error_message, created_at, updated_at, started_at, completed_at FROM po_bill_manual_jobs WHERE id = ?`, [id]);
    if (!row)
        throw new Error(`PO Bill job ${id} was not found.`);
    return mapPoBillManualJobRow(row);
}
async function claimNextPoBillManualJob() {
    const candidate = await (0, db_1.queryOne)(`SELECT id FROM po_bill_manual_jobs WHERE status = 'pending' ORDER BY created_at ASC, id ASC LIMIT 1`);
    if (!candidate)
        return null;
    const result = await (0, db_1.execute)(`UPDATE po_bill_manual_jobs SET status = 'running', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'`, [candidate.id]);
    return result.affectedRows > 0 ? getPoBillManualJobById(candidate.id) : null;
}
async function completePoBillManualJob(input) {
    await (0, db_1.execute)(`UPDATE po_bill_manual_jobs SET status = ?, result_json = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [input.status, input.result ? JSON.stringify(input.result) : null, input.errorMessage || null, input.id]);
}
async function cleanupOrphanedPoBillManualJobs() {
    await (0, db_1.execute)(`UPDATE po_bill_manual_jobs SET status = 'failed', error_message = 'Job was interrupted by a server restart or timeout.', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE status = 'running'`);
}
async function reclaimStalePoBillManualJobs(minutes = 5) {
    await (0, db_1.execute)(`UPDATE po_bill_manual_jobs SET status = 'failed', error_message = 'Job timed out after exceeding maximum duration.', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE status = 'running' AND updated_at < ?`, [staleJobCutoff(minutes)]);
}
async function touchPoBillManualJob(id) {
    await (0, db_1.execute)(`UPDATE po_bill_manual_jobs SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'`, [id]);
}
async function enqueueShopFloorValidationJob(input) {
    const existing = await (0, db_1.queryOne)(`SELECT id FROM shop_floor_validation_jobs WHERE picking_id = ? AND job_type = ? AND status IN ('pending', 'running') LIMIT 1`, [input.pickingId, input.jobType]);
    if (existing) {
        return getShopFloorValidationJobById(existing.id);
    }
    const id = (0, crypto_1.randomUUID)();
    const now = new Date().toISOString();
    await (0, db_1.execute)(`INSERT INTO shop_floor_validation_jobs (id, job_type, picking_id, actor_email, actor_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`, [id, input.jobType, input.pickingId, input.actorEmail, input.actorName, now, now]);
    return getShopFloorValidationJobById(id);
}
async function getShopFloorValidationJobById(id) {
    const row = await (0, db_1.queryOne)(`SELECT id, job_type, picking_id, actor_email, actor_name, status, error_message, created_at, updated_at, started_at, completed_at FROM shop_floor_validation_jobs WHERE id = ?`, [id]);
    if (!row)
        throw new Error(`Shop floor validation job ${id} was not found.`);
    return mapShopFloorValidationJobRow(row);
}
async function claimNextShopFloorValidationJob() {
    const candidate = await (0, db_1.queryOne)(`SELECT id FROM shop_floor_validation_jobs WHERE status = 'pending' ORDER BY created_at ASC, id ASC LIMIT 1`);
    if (!candidate)
        return null;
    const result = await (0, db_1.execute)(`UPDATE shop_floor_validation_jobs SET status = 'running', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'`, [candidate.id]);
    return result.affectedRows > 0 ? getShopFloorValidationJobById(candidate.id) : null;
}
async function completeShopFloorValidationJob(input) {
    await (0, db_1.execute)(`UPDATE shop_floor_validation_jobs SET status = ?, error_message = ?, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [input.status, input.errorMessage || null, input.id]);
}
async function touchShopFloorValidationJob(id) {
    await (0, db_1.execute)(`UPDATE shop_floor_validation_jobs SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'`, [id]);
}
async function reclaimStaleShopFloorValidationJobs(minutes = 15) {
    await (0, db_1.execute)(`UPDATE shop_floor_validation_jobs SET status = 'pending', started_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE status = 'running' AND updated_at < ?`, [staleJobCutoff(minutes)]);
}
async function getActiveShopFloorValidationJobs(jobType = 'receipt') {
    const rows = await (0, db_1.queryAll)(`SELECT id, job_type, picking_id, actor_email, actor_name, status, error_message, created_at, updated_at, started_at, completed_at FROM shop_floor_validation_jobs WHERE job_type = ? AND status IN ('pending', 'running') ORDER BY created_at ASC`, [jobType]);
    return rows.map(mapShopFloorValidationJobRow);
}
async function getRecentShopFloorValidationJobs(jobType = 'receipt', limit = 20) {
    const rows = await (0, db_1.queryAll)(`SELECT id, job_type, picking_id, actor_email, actor_name, status, error_message, created_at, updated_at, started_at, completed_at FROM shop_floor_validation_jobs WHERE job_type = ? ORDER BY created_at DESC LIMIT ?`, [jobType, limit]);
    return rows.map(mapShopFloorValidationJobRow);
}
async function deleteMpesaStatementBatch(id) {
    const batch = await getMpesaStatementBatchById(id);
    await (0, db_1.execute)(`
      DELETE FROM mpesa_transactions
      WHERE batch_id = ?
    `, [id]);
    await (0, db_1.execute)(`
      DELETE FROM mpesa_statement_batches
      WHERE id = ?
    `, [id]);
    return batch;
}
async function getMpesaTransactionsByBatchId(batchId) {
    const rows = await (0, db_1.queryAll)(`
      SELECT
        id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
        paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
        transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
        user_supplier, review_status, notes, ai_notes, candidates_json, raw_json, created_at, updated_at
      FROM mpesa_transactions
      WHERE batch_id = ?
      ORDER BY row_index ASC, id ASC
    `, [batchId]);
    return rows.map(mapMpesaTransactionRow);
}
async function getMpesaTransactionsByIds(ids) {
    const uniqueIds = [...new Set(ids.map((id) => String(id || '').trim()).filter(Boolean))];
    if (uniqueIds.length === 0) {
        return [];
    }
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = await (0, db_1.queryAll)(`
      SELECT
        id, batch_id, row_index, transaction_date, completion_time, receipt_number, details,
        paid_in, withdrawn, balance, amount, direction, counterparty, phone_number,
        transaction_type, matched_po_id, matched_po_name, match_confidence, user_category,
        user_supplier, review_status, notes, ai_notes, candidates_json, raw_json,
        created_at, updated_at
      FROM mpesa_transactions
      WHERE id IN (${placeholders})
    `, uniqueIds);
    return rows.map(mapMpesaTransactionRow);
}
async function getMpesaTransactionExplorerOptions() {
    const [categoryRows, monthRows, statementRows] = await Promise.all([
        (0, db_1.queryAll)(`
        SELECT DISTINCT COALESCE(NULLIF(user_category, ''), transaction_type, 'unknown') AS category
        FROM mpesa_transactions
        ORDER BY category ASC
      `),
        (0, db_1.queryAll)(`
        SELECT DISTINCT SUBSTR(transaction_date, 1, 7) AS month
        FROM mpesa_transactions
        WHERE transaction_date IS NOT NULL AND transaction_date <> ''
        ORDER BY month DESC
      `),
        (0, db_1.queryAll)(`
        SELECT id, original_filename, created_at, transaction_count
        FROM mpesa_statement_batches
        ORDER BY created_at DESC, id DESC
      `),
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
async function getMpesaTransactionExplorerRows(filters) {
    const dialect = (0, db_1.getDatabaseDialect)();
    const searchTextExpression = dialect === 'mysql'
        ? `LOWER(CONCAT_WS(' ', t.counterparty, t.user_supplier, t.details, t.phone_number, t.receipt_number, t.matched_po_name, t.notes, t.ai_notes, CAST(COALESCE(t.amount, 0) AS CHAR), CAST(COALESCE(t.balance, 0) AS CHAR), t.raw_json, b.original_filename))`
        : `LOWER(COALESCE(t.counterparty, '') || ' ' || COALESCE(t.user_supplier, '') || ' ' || COALESCE(t.details, '') || ' ' || COALESCE(t.phone_number, '') || ' ' || COALESCE(t.receipt_number, '') || ' ' || COALESCE(t.matched_po_name, '') || ' ' || COALESCE(t.notes, '') || ' ' || COALESCE(t.ai_notes, '') || ' ' || CAST(COALESCE(t.amount, 0) AS TEXT) || ' ' || CAST(COALESCE(t.balance, 0) AS TEXT) || ' ' || COALESCE(t.raw_json, '') || ' ' || COALESCE(b.original_filename, ''))`;
    const where = [];
    const params = [];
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
    }
    else if (filters.partyRole === 'receiver') {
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
    const rows = await (0, db_1.queryAll)(`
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
    `, params);
    return rows.map(mapMpesaTransactionExplorerRow);
}
async function getReviewedSalaryAdvanceTransactionsByPeriod(input) {
    const rows = await (0, db_1.queryAll)(`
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
    `, [input.periodStart, input.periodEnd]);
    return rows.map(mapMpesaTransactionRow);
}
/** Get all matched transactions across all batches from a given month onwards, skipping already-verified ones */
async function getMatchedOutgoingTransactionsSince(fromMonth) {
    const rows = await (0, db_1.queryAll)(`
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
    `, [fromMonth]);
    return rows.map(mapMpesaTransactionRow);
}
/** Get all matched incoming customer receipt transactions across all batches from a given month, skipping already-verified ones */
async function getMatchedIncomingTransactionsSince(fromMonth) {
    const rows = await (0, db_1.queryAll)(`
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
    `, [fromMonth]);
    return rows.map(mapMpesaTransactionRow);
}
async function refreshMpesaStatementBatchReviewState(batchId) {
    const summary = await (0, db_1.queryOne)(`
      SELECT
        COUNT(*) AS transaction_count,
        COALESCE(SUM(CASE WHEN matched_po_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS matched_count,
        COALESCE(SUM(CASE WHEN review_status <> 'new' THEN 1 ELSE 0 END), 0) AS reviewed_count
      FROM mpesa_transactions
      WHERE batch_id = ?
    `, [batchId]);
    const transactionCount = Number(summary?.transaction_count || 0);
    const matchedCount = Number(summary?.matched_count || 0);
    const reviewedCount = Number(summary?.reviewed_count || 0);
    const status = transactionCount > 0 && reviewedCount >= transactionCount ? 'parsed' : 'needs_review';
    await (0, db_1.execute)(`
      UPDATE mpesa_statement_batches
      SET
        status = ?,
        transaction_count = ?,
        matched_count = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `, [status, transactionCount, matchedCount, batchId]);
}
async function autoVerifyMpesaTransactionsByRule(batchId) {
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
    const affectedBatchRows = await (0, db_1.queryAll)(`
      SELECT DISTINCT batch_id
      FROM mpesa_transactions
      WHERE ${autoVerifyCondition}
        AND (review_status IS NULL OR review_status <> 'verified')
        ${batchFilter}
    `, params);
    if (!affectedBatchRows.length) {
        return 0;
    }
    const result = await (0, db_1.execute)(`
      UPDATE mpesa_transactions
      SET
        review_status = 'verified',
        updated_at = CURRENT_TIMESTAMP
      WHERE ${autoVerifyCondition}
        AND (review_status IS NULL OR review_status <> 'verified')
        ${batchFilter}
    `, params);
    for (const row of affectedBatchRows) {
        await refreshMpesaStatementBatchReviewState(row.batch_id);
    }
    return result.affectedRows;
}
async function updateMpesaTransactions(batchId, patches) {
    for (const patch of patches) {
        const shouldUpdateMatchConfidence = Object.prototype.hasOwnProperty.call(patch, 'matchConfidence');
        const shouldUpdateCandidates = Object.prototype.hasOwnProperty.call(patch, 'candidates');
        const shouldUpdateNotes = Object.prototype.hasOwnProperty.call(patch, 'notes') && patch.notes !== undefined;
        const shouldUpdateAiNotes = Object.prototype.hasOwnProperty.call(patch, 'aiNotes') && patch.aiNotes !== undefined;
        await (0, db_1.execute)(`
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
      `, [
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
        ]);
    }
    await refreshMpesaStatementBatchReviewState(batchId);
    return getMpesaStatementBatchById(batchId);
}
async function updateMpesaTransactionAdminReviewFields(patches) {
    const batchIds = new Set();
    for (const patch of patches) {
        if (!patch.id || !patch.batchId) {
            continue;
        }
        const shouldUpdateNotes = Object.prototype.hasOwnProperty.call(patch, 'notes') && patch.notes !== undefined;
        const shouldUpdateAiNotes = Object.prototype.hasOwnProperty.call(patch, 'aiNotes') && patch.aiNotes !== undefined;
        const shouldUpdateMatchedPo = Object.prototype.hasOwnProperty.call(patch, 'matchedPoId');
        await (0, db_1.execute)(`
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
      `, [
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
        ]);
        batchIds.add(patch.batchId);
    }
    for (const batchId of batchIds) {
        await refreshMpesaStatementBatchReviewState(batchId);
    }
    return batchIds.size;
}
async function insertLog(entry) {
    const id = (0, uuid_1.v4)();
    await (0, db_1.execute)(`
      INSERT INTO logs (id, history_id, level, message, context_json)
      VALUES (?, ?, ?, ?, ?)
    `, [id, entry.historyId || null, entry.level, entry.message, JSON.stringify(entry.context || {})]);
    return id;
}
async function getRecentLogs(limit = 50, historyId) {
    const rows = historyId
        ? await (0, db_1.queryAll)(`
          SELECT id, history_id, level, message, context_json, created_at
          FROM logs
          WHERE history_id = ?
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `, [historyId, limit])
        : await (0, db_1.queryAll)(`
          SELECT id, history_id, level, message, context_json, created_at
          FROM logs
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `, [limit]);
    return rows.map((row) => ({
        id: row.id,
        historyId: row.history_id,
        level: row.level,
        message: row.message,
        context: (0, helpers_1.safeJsonParse)(row.context_json, {}),
        createdAt: row.created_at,
    }));
}
async function getSentReportLogs(limit = 30) {
    const maxLimit = Math.max(1, Math.min(limit, 100));
    const rows = await (0, db_1.queryAll)(`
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
    `, [maxLimit * 2]);
    const results = [];
    for (const row of rows) {
        const ctx = (0, helpers_1.safeJsonParse)(row.context_json, {});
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
            let reportType = 'custom_email';
            if (id === 'weekly-shop-floor-report')
                reportType = 'weekly_pdf';
            else if (id === 'mpesa-review')
                reportType = 'mpesa_review';
            else if (id === 'mo-overtime')
                reportType = 'overtime_suggestion';
            else if (id === 'mo-stock-shortage-report')
                reportType = 'mo_stock_shortage';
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
function mapHistoryRow(row) {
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
async function insertHistory(entry) {
    const id = (0, uuid_1.v4)();
    await (0, db_1.execute)(`
      INSERT INTO history (
        id, order_id, order_name, attachment_id, attachment_name, status, summary, error_message,
        computed_signature, stored_signature, signature_comparison, send_skipped, signature_written
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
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
    ]);
    return getHistoryById(id);
}
async function updateHistory(id, patch) {
    const current = await getHistoryById(id);
    await (0, db_1.execute)(`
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
    `, [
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
    ]);
    return getHistoryById(id);
}
async function getHistoryById(id) {
    const row = await (0, db_1.queryOne)(`
      SELECT
        id, order_id, order_name, attachment_id, attachment_name, status, summary, error_message,
        extracted_result_id, computed_signature, stored_signature, signature_comparison,
        send_skipped, signature_written, created_at, updated_at
      FROM history
      WHERE id = ?
    `, [id]);
    if (!row) {
        throw new Error(`History entry ${id} was not found.`);
    }
    return mapHistoryRow(row);
}
async function getRecentHistory(limit = 20, orderId) {
    const rows = orderId
        ? await (0, db_1.queryAll)(`
          SELECT
            id, order_id, order_name, attachment_id, attachment_name, status, summary, error_message,
            extracted_result_id, computed_signature, stored_signature, signature_comparison,
            send_skipped, signature_written, created_at, updated_at
          FROM history
          WHERE order_id = ?
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `, [orderId, limit])
        : await (0, db_1.queryAll)(`
          SELECT
            id, order_id, order_name, attachment_id, attachment_name, status, summary, error_message,
            extracted_result_id, computed_signature, stored_signature, signature_comparison,
            send_skipped, signature_written, created_at, updated_at
          FROM history
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `, [limit]);
    return rows.map(mapHistoryRow);
}
function mapExtractedResult(row) {
    return {
        id: row.id,
        historyId: row.history_id,
        orderId: Number(row.order_id),
        orderName: row.order_name,
        attachmentId: Number(row.attachment_id),
        attachmentName: row.attachment_name,
        resultJson: (0, helpers_1.safeJsonParse)(row.result_json, {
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
async function insertExtractedResult(entry) {
    const id = (0, uuid_1.v4)();
    await (0, db_1.execute)(`
      INSERT INTO extracted_results (
        id, history_id, order_id, order_name, attachment_id, attachment_name, result_json, raw_text, pdf_signature
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        id,
        entry.historyId,
        entry.orderId,
        entry.orderName,
        entry.attachmentId,
        entry.attachmentName,
        JSON.stringify(entry.resultJson),
        entry.rawText,
        entry.pdfSignature || null,
    ]);
    await updateHistory(entry.historyId, { extractedResultId: id });
    return getExtractedResultByHistoryId(entry.historyId);
}
async function getExtractedResultByHistoryId(historyId) {
    const row = await (0, db_1.queryOne)(`
      SELECT
        id, history_id, order_id, order_name, attachment_id, attachment_name,
        result_json, raw_text, pdf_signature, created_at
      FROM extracted_results
      WHERE history_id = ?
    `, [historyId]);
    return row ? mapExtractedResult(row) : null;
}
async function getLatestExtractedResultByOrderId(orderId) {
    const row = await (0, db_1.queryOne)(`
      SELECT
        er.id, er.history_id, er.order_id, er.order_name, er.attachment_id, er.attachment_name,
        er.result_json, er.raw_text, er.pdf_signature, er.created_at
      FROM extracted_results er
      INNER JOIN history h ON h.id = er.history_id
      WHERE er.order_id = ?
      ORDER BY h.updated_at DESC, h.id DESC
      LIMIT 1
    `, [orderId]);
    return row ? mapExtractedResult(row) : null;
}
async function getLatestExtractedResultByOrderName(orderName) {
    const cleanName = String(orderName || '').trim();
    if (!cleanName)
        return null;
    const row = await (0, db_1.queryOne)(`
      SELECT
        er.id, er.history_id, er.order_id, er.order_name, er.attachment_id, er.attachment_name,
        er.result_json, er.raw_text, er.pdf_signature, er.created_at
      FROM extracted_results er
      INNER JOIN history h ON h.id = er.history_id
      WHERE UPPER(TRIM(er.order_name)) = UPPER(TRIM(?))
      ORDER BY h.updated_at DESC, h.id DESC
      LIMIT 1
    `, [cleanName]);
    return row ? mapExtractedResult(row) : null;
}
async function getProcessedStockVariantIds(orderId, extractionSignature) {
    const rows = await (0, db_1.queryAll)(`
      SELECT spi.variant_id
      FROM stock_processed_items spi
      LEFT JOIN stock_reversed_items sri ON sri.processed_item_id = spi.id
      WHERE spi.order_id = ? AND spi.extraction_signature = ? AND sri.processed_item_id IS NULL
    `, [orderId, extractionSignature]);
    return rows.map((row) => Number(row.variant_id));
}
async function getUnreversedProcessedStockItemsForOrder(orderId) {
    const rows = await (0, db_1.queryAll)(`
      SELECT
        spi.id, spi.order_id, spi.extraction_signature, spi.variant_id,
        spi.normalized_color, spi.quantity_added_meters, spi.history_id, spi.created_at
      FROM stock_processed_items spi
      LEFT JOIN stock_reversed_items sri ON sri.processed_item_id = spi.id
      WHERE spi.order_id = ? AND sri.processed_item_id IS NULL
      ORDER BY spi.created_at DESC, spi.id DESC
    `, [orderId]);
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
async function insertProcessedStockItem(entry) {
    const id = (0, uuid_1.v4)();
    const dialect = (0, db_1.getDatabaseDialect)();
    const sql = dialect === 'mysql'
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
    await (0, db_1.execute)(sql, [
        id,
        entry.orderId,
        entry.extractionSignature,
        entry.variantId,
        entry.normalizedColor,
        entry.quantityAddedMeters,
        entry.historyId || null,
    ]);
}
async function markProcessedStockItemReversed(processedItemId, orderId) {
    const dialect = (0, db_1.getDatabaseDialect)();
    const sql = dialect === 'mysql'
        ? `
          INSERT IGNORE INTO stock_reversed_items (processed_item_id, order_id)
          VALUES (?, ?)
        `
        : `
          INSERT OR IGNORE INTO stock_reversed_items (processed_item_id, order_id)
          VALUES (?, ?)
        `;
    await (0, db_1.execute)(sql, [processedItemId, orderId]);
}
async function hasPoBillUnreadableNotification(attachmentId) {
    const rows = await (0, db_1.queryAll)(`
      SELECT attachment_id
      FROM po_bill_unreadable_notifications
      WHERE attachment_id = ?
      LIMIT 1
    `, [attachmentId]);
    return rows.length > 0;
}
async function recordPoBillUnreadableNotification(attachmentId, attachmentName) {
    const sql = (0, db_1.getDatabaseDialect)() === 'mysql'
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
    await (0, db_1.execute)(sql, [attachmentId, attachmentName || '']);
}
async function hasAiCredentialFailureNotification(attachmentId, failureSignature) {
    const rows = await (0, db_1.queryAll)(`
      SELECT attachment_id
      FROM ai_credential_failure_notifications
      WHERE attachment_id = ? AND failure_signature = ?
      LIMIT 1
    `, [attachmentId, failureSignature]);
    return rows.length > 0;
}
async function recordAiCredentialFailureNotification(input) {
    const sql = (0, db_1.getDatabaseDialect)() === 'mysql'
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
    await (0, db_1.execute)(sql, [
        input.attachmentId,
        input.failureSignature,
        input.provider || '',
        input.model || '',
    ]);
}
function mapPoBillProcessedDocument(row) {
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
async function getPoBillProcessedDocumentsByAttachmentIds(attachmentIds) {
    const ids = [...new Set(attachmentIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
    if (ids.length === 0) {
        return {};
    }
    const placeholders = ids.map(() => '?').join(', ');
    const rows = await (0, db_1.queryAll)(`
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
    `, ids);
    return rows.reduce((acc, row) => {
        const entry = mapPoBillProcessedDocument(row);
        acc[entry.attachmentId] = entry;
        return acc;
    }, {});
}
async function resetPoBillExhaustedDocuments() {
    const result = await (0, db_1.execute)(`UPDATE po_bill_processed_documents
     SET attempt_count = 0, updated_at = CURRENT_TIMESTAMP
     WHERE status NOT IN ('processed', 'processed_with_warnings', 'delivery_note')`);
    return result.affectedRows || 0;
}
async function getPoBillProcessedDocumentsByInvoiceFingerprint(invoiceFingerprint) {
    const fingerprint = String(invoiceFingerprint || '').trim();
    if (!fingerprint) {
        return [];
    }
    const rows = await (0, db_1.queryAll)(`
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
    `, [fingerprint]);
    return rows.map(mapPoBillProcessedDocument);
}
async function getLatestPoBillProcessedDocumentsByPurchaseOrderIds(purchaseOrderIds) {
    const ids = [...new Set(purchaseOrderIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
    if (ids.length === 0) {
        return {};
    }
    const placeholders = ids.map(() => '?').join(', ');
    const rows = await (0, db_1.queryAll)(`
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
    `, ids);
    return rows.reduce((acc, row) => {
        const entry = mapPoBillProcessedDocument(row);
        if (entry.purchaseOrderId && !acc[entry.purchaseOrderId]) {
            acc[entry.purchaseOrderId] = entry;
        }
        return acc;
    }, {});
}
async function upsertPoBillProcessedDocument(entry) {
    const dialect = (0, db_1.getDatabaseDialect)();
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
        await (0, db_1.execute)(`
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
      `, values);
        return;
    }
    await (0, db_1.execute)(`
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
    `, values);
}
async function acquirePoBillProcessingLock(attachmentId) {
    const safeAttachmentId = Number(attachmentId);
    if (!Number.isSafeInteger(safeAttachmentId) || safeAttachmentId <= 0) {
        return false;
    }
    if ((0, db_1.getDatabaseDialect)() === 'mysql') {
        await (0, db_1.execute)(`
        DELETE FROM po_bill_processing_locks
        WHERE acquired_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 2 HOUR)
      `);
    }
    else {
        await (0, db_1.execute)(`
        DELETE FROM po_bill_processing_locks
        WHERE datetime(acquired_at) < datetime('now', '-2 hours')
      `);
    }
    const sql = (0, db_1.getDatabaseDialect)() === 'mysql'
        ? `
          INSERT IGNORE INTO po_bill_processing_locks (attachment_id)
          VALUES (?)
        `
        : `
          INSERT OR IGNORE INTO po_bill_processing_locks (attachment_id)
          VALUES (?)
        `;
    const result = await (0, db_1.execute)(sql, [safeAttachmentId]);
    return result.affectedRows > 0;
}
async function releasePoBillProcessingLock(attachmentId) {
    await (0, db_1.execute)(`
      DELETE FROM po_bill_processing_locks
      WHERE attachment_id = ?
    `, [attachmentId]);
}
async function acquireStockProcessingLock(orderId, extractionSignature) {
    if ((0, db_1.getDatabaseDialect)() === 'mysql') {
        await (0, db_1.execute)(`
        DELETE FROM stock_processing_locks
        WHERE acquired_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 2 HOUR)
      `);
    }
    else {
        await (0, db_1.execute)(`
        DELETE FROM stock_processing_locks
        WHERE datetime(acquired_at) < datetime('now', '-2 hours')
      `);
    }
    const lockKey = `${orderId}:${extractionSignature}`;
    const sql = (0, db_1.getDatabaseDialect)() === 'mysql'
        ? `
          INSERT IGNORE INTO stock_processing_locks (lock_key, order_id, extraction_signature)
          VALUES (?, ?, ?)
        `
        : `
          INSERT OR IGNORE INTO stock_processing_locks (lock_key, order_id, extraction_signature)
          VALUES (?, ?, ?)
        `;
    const result = await (0, db_1.execute)(sql, [lockKey, orderId, extractionSignature]);
    return result.affectedRows > 0;
}
async function releaseStockProcessingLock(orderId, extractionSignature) {
    await (0, db_1.execute)(`
      DELETE FROM stock_processing_locks
      WHERE lock_key = ?
    `, [`${orderId}:${extractionSignature}`]);
}
async function isStockProcessingLocked(orderId, extractionSignature) {
    const row = await (0, db_1.queryOne)(`
      SELECT lock_key
      FROM stock_processing_locks
      WHERE lock_key = ?
    `, [`${orderId}:${extractionSignature}`]);
    return Boolean(row);
}
async function insertAuthLoginChallenge(entry) {
    const id = (0, uuid_1.v4)();
    await (0, db_1.execute)(`
      INSERT INTO auth_login_challenges (
        id, email, code_hash, redirect_path, expires_at, attempts_remaining, requested_ip
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [id, entry.email, entry.codeHash, entry.redirectPath, entry.expiresAt, entry.attemptsRemaining, entry.requestedIp || null]);
    return id;
}
async function getLatestActiveAuthLoginChallenge(email) {
    const otpTtlMinutes = Math.max(1, Number(env_1.env.AUTH_OTP_TTL_MINUTES || 10));
    const sql = (0, db_1.getDatabaseDialect)() === 'mysql'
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
    const row = await (0, db_1.queryOne)(sql, [email, otpTtlMinutes]);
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
async function updateAuthLoginChallenge(id, patch) {
    const current = await (0, db_1.queryOne)(`
      SELECT attempts_remaining, consumed_at
      FROM auth_login_challenges
      WHERE id = ?
    `, [id]);
    if (!current) {
        return;
    }
    await (0, db_1.execute)(`
      UPDATE auth_login_challenges
      SET
        attempts_remaining = ?,
        consumed_at = CASE
          WHEN ? = 1 THEN COALESCE(consumed_at, CURRENT_TIMESTAMP)
          ELSE consumed_at
        END
      WHERE id = ?
    `, [patch.attemptsRemaining ?? Number(current.attempts_remaining), patch.consumed ? 1 : 0, id]);
}
async function consumeAllAuthChallengesForEmail(email) {
    await (0, db_1.execute)(`
      UPDATE auth_login_challenges
      SET consumed_at = COALESCE(consumed_at, CURRENT_TIMESTAMP)
      WHERE email = ? AND consumed_at IS NULL
    `, [email]);
}
async function insertAuthSession(entry) {
    const id = (0, uuid_1.v4)();
    await (0, db_1.execute)(`
      INSERT INTO auth_sessions (
        id, email, role, apps, csrf_token, user_agent_hash, ip_address, expires_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [id, entry.email, entry.role || 'user', entry.apps ? JSON.stringify(entry.apps) : null, entry.csrfToken, entry.userAgentHash, entry.ipAddress || null, entry.expiresAt]);
    return id;
}
async function getAuthSession(id) {
    const row = await (0, db_1.queryOne)(`
      SELECT
        id, email, role, apps, csrf_token, user_agent_hash, ip_address, expires_at, revoked_at, created_at, last_seen_at
      FROM auth_sessions
      WHERE id = ?
    `, [id]);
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
async function touchAuthSession(id, expiresAt) {
    await (0, db_1.execute)(`
      UPDATE auth_sessions
      SET
        expires_at = ?,
        last_seen_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revoked_at IS NULL
    `, [expiresAt, id]);
}
async function revokeAuthSession(id) {
    await (0, db_1.execute)(`
      UPDATE auth_sessions
      SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP)
      WHERE id = ?
    `, [id]);
}
async function revokeExpiredAuthSessions() {
    const sql = (0, db_1.getDatabaseDialect)() === 'mysql'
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
    await (0, db_1.execute)(sql);
}
async function insertAuthAttempt(entry) {
    await (0, db_1.execute)(`
      INSERT INTO auth_attempts (id, scope, email, ip_address, success)
      VALUES (?, ?, ?, ?, ?)
    `, [(0, uuid_1.v4)(), entry.scope, entry.email || null, entry.ipAddress || null, entry.success ? 1 : 0]);
}
async function countRecentAuthAttempts(scope, windowMinutes, filters = {}) {
    const conditions = ['scope = ?'];
    const parameters = [scope];
    if ((0, db_1.getDatabaseDialect)() === 'mysql') {
        conditions.push('created_at >= ?');
        parameters.push(nowMinusMinutesIso(windowMinutes));
    }
    else {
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
    const row = await (0, db_1.queryOne)(`
      SELECT COUNT(*) as attempt_count
      FROM auth_attempts
      WHERE ${conditions.join(' AND ')}
    `, parameters);
    return Number(row?.attempt_count || 0);
}
function mapAuthLoginEvent(row) {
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
async function insertAuthLoginEvent(entry) {
    await (0, db_1.execute)(`
      INSERT INTO auth_login_events (
        id, email, role, event_type, auth_method, success, ip_address,
        location_label, location_source, user_agent, detail
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        (0, uuid_1.v4)(),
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
    ]);
}
async function getRecentAuthLoginEvents(limit = 50) {
    const rows = await (0, db_1.queryAll)(`
      SELECT
        id, email, role, event_type, auth_method, success, ip_address,
        location_label, location_source, user_agent, detail, created_at
      FROM auth_login_events
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `, [limit]);
    return rows.map(mapAuthLoginEvent);
}
async function getAuthUserLastSeenByEmail() {
    const rows = await (0, db_1.queryAll)(`
      SELECT email, MAX(last_seen_at) AS last_seen_at
      FROM auth_sessions
      GROUP BY email
    `);
    return Object.fromEntries(rows.map((row) => [String(row.email || '').toLowerCase(), row.last_seen_at]));
}
function mapLegacyRoleToApps(role) {
    if (!role || role === 'admin' || role === 'user')
        return [];
    if (role === 'finance')
        return ['mpesa', 'po-automation', 'purchase-orders', 'invoice-parser', 'extractions'];
    if (role === 'operations')
        return ['sales-orders', 'purchase-orders', 'extractions', 'jobs'];
    if (role === 'operator')
        return ['shop-floor'];
    if (role === 'viewer')
        return [];
    return [];
}
async function upsertApprovedAuthUser(email, role = 'user', apps, active = true, passwordHash) {
    const dialect = (0, db_1.getDatabaseDialect)();
    const appsJson = apps ? JSON.stringify(apps) : null;
    if (dialect === 'mysql') {
        await (0, db_1.execute)(`
        INSERT INTO auth_approved_users (email, role, apps, active, password_hash)
        VALUES (?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          role = VALUES(role),
          apps = VALUES(apps),
          active = VALUES(active),
          password_hash = COALESCE(VALUES(password_hash), password_hash),
          updated_at = CURRENT_TIMESTAMP
      `, [email.toLowerCase(), role, appsJson, active ? 1 : 0, passwordHash || null]);
    }
    else {
        await (0, db_1.execute)(`
        INSERT INTO auth_approved_users (email, role, apps, active, password_hash)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET
          role = excluded.role,
          apps = excluded.apps,
          active = excluded.active,
          password_hash = COALESCE(excluded.password_hash, auth_approved_users.password_hash),
          updated_at = CURRENT_TIMESTAMP
      `, [email.toLowerCase(), role, appsJson, active ? 1 : 0, passwordHash || null]);
    }
}
function parseDbActiveFlag(val) {
    if (val === true || val === 1 || val === '1')
        return true;
    if (typeof val === 'string' && val.trim().toLowerCase() === 'true')
        return true;
    return false;
}
async function getApprovedAuthUserByEmail(email) {
    const row = await (0, db_1.queryOne)(`
      SELECT email, role, apps, active, password_hash, created_at, updated_at
      FROM auth_approved_users
      WHERE email = ?
    `, [email.toLowerCase()]);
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
async function getApprovedAuthUsers() {
    const rows = await (0, db_1.queryAll)(`
      SELECT email, role, apps, active, password_hash, created_at, updated_at
      FROM auth_approved_users
      ORDER BY active DESC, email ASC
    `);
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
async function countApprovedAuthUsers() {
    const row = await (0, db_1.queryOne)(`
      SELECT COUNT(*) AS total_count
      FROM auth_approved_users
    `);
    return Number(row?.total_count || 0);
}
async function getAppUserProfile(email) {
    const row = await (0, db_1.queryOne)('SELECT email, display_name, odoo_employee_id, photo_url, synced_at FROM app_user_profiles WHERE email = ?', [email.trim().toLowerCase()]);
    return row ? { email: row.email, displayName: row.display_name, odooEmployeeId: row.odoo_employee_id, photoUrl: row.photo_url || null, syncedAt: row.synced_at } : null;
}
async function saveAppUserProfile(input) {
    const params = [input.email.trim().toLowerCase(), input.displayName.trim(), input.odooEmployeeId || null, input.photoUrl || null];
    if ((0, db_1.getDatabaseDialect)() === 'mysql') {
        await (0, db_1.execute)(`INSERT INTO app_user_profiles (email, display_name, odoo_employee_id, photo_url, synced_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), odoo_employee_id = COALESCE(VALUES(odoo_employee_id), odoo_employee_id), photo_url = COALESCE(VALUES(photo_url), photo_url), synced_at = CURRENT_TIMESTAMP`, params);
    }
    else {
        await (0, db_1.execute)(`INSERT INTO app_user_profiles (email, display_name, odoo_employee_id, photo_url, synced_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(email) DO UPDATE SET display_name = excluded.display_name, odoo_employee_id = COALESCE(excluded.odoo_employee_id, odoo_employee_id), photo_url = COALESCE(excluded.photo_url, photo_url), synced_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP`, params);
    }
}
async function getAllAppUserProfiles() {
    const rows = await (0, db_1.queryAll)('SELECT email, display_name, photo_url FROM app_user_profiles');
    const map = new Map();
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
async function updateUserPhoto(email, photoUrl) {
    const cleanEmail = email.trim().toLowerCase();
    const existing = await getAppUserProfile(cleanEmail);
    if (existing) {
        await (0, db_1.execute)('UPDATE app_user_profiles SET photo_url = ?, updated_at = CURRENT_TIMESTAMP WHERE email = ?', [photoUrl || null, cleanEmail]);
    }
    else {
        const displayName = cleanEmail.split('@')[0].replace(/[._-]+/g, ' ').replace(/\d+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()) || cleanEmail;
        await saveAppUserProfile({ email: cleanEmail, displayName, photoUrl });
    }
    await updateShopFloorOperatorPhoto(cleanEmail, photoUrl).catch(() => { });
}
let shopFloorOperatorsRamCache = null;
function invalidateShopFloorOperatorsRamCache() {
    shopFloorOperatorsRamCache = null;
}
async function getShopFloorOperatorsFromDb() {
    const now = Date.now();
    if (shopFloorOperatorsRamCache && shopFloorOperatorsRamCache.freshUntil > now) {
        return shopFloorOperatorsRamCache.data;
    }
    try {
        const rows = await (0, db_1.queryAll)(`
      SELECT id, name, job_title, department, work_email, mobile_phone, user_id, user_name, photo_url,
             checked_in, checked_out, check_in_time, assigned_items_json, priority, active, synced_at, pin
      FROM shop_floor_operators
      WHERE active = 1
      ORDER BY priority ASC, name ASC
    `);
        const result = rows.map((r) => ({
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
                }
                catch {
                    return [];
                }
            })(),
            priority: Number(r.priority || 2),
            active: Boolean(r.active),
            syncedAt: formatDbDateString(r.synced_at),
            pin: r.pin ? String(r.pin).trim() : null,
        })).filter((op) => !(0, shopFloorReporting_1.isExcludedFromOperators)({ name: op.name, workEmail: op.workEmail }));
        shopFloorOperatorsRamCache = { data: result, freshUntil: now + 30 * 1000 };
        return result;
    }
    catch (_err) {
        return [];
    }
}
async function upsertShopFloorOperators(operators) {
    if (!operators.length)
        return;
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
        if ((0, db_1.getDatabaseDialect)() === 'mysql') {
            await (0, db_1.execute)(`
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
        }
        else {
            await (0, db_1.execute)(`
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
async function getShopFloorOperatorByPin(pin) {
    const cleanPin = String(pin || '').trim();
    if (!cleanPin)
        return null;
    const rows = await (0, db_1.queryAll)(`
    SELECT id, name, job_title, department, work_email, mobile_phone, user_id, user_name, photo_url,
           checked_in, checked_out, check_in_time, assigned_items_json, priority, active, synced_at, pin
    FROM shop_floor_operators
    WHERE active = 1 AND pin = ?
    LIMIT 1
  `, [cleanPin]);
    if (!rows.length)
        return null;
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
            }
            catch {
                return [];
            }
        })(),
        priority: Number(r.priority || 2),
        active: Boolean(r.active),
        syncedAt: formatDbDateString(r.synced_at),
        pin: r.pin ? String(r.pin).trim() : null,
    };
}
async function deactivateShopFloorOperatorsNotIn(activeIds) {
    invalidateShopFloorOperatorsRamCache();
    if (!activeIds.length) {
        await (0, db_1.execute)('UPDATE shop_floor_operators SET active = 0, updated_at = CURRENT_TIMESTAMP');
        return;
    }
    const placeholders = activeIds.map(() => '?').join(', ');
    await (0, db_1.execute)(`UPDATE shop_floor_operators SET active = 0, updated_at = CURRENT_TIMESTAMP WHERE id NOT IN (${placeholders})`, activeIds);
}
async function updateShopFloorOperatorPhoto(emailOrId, photoUrl) {
    invalidateShopFloorOperatorsRamCache();
    if (typeof emailOrId === 'number' || /^\d+$/.test(String(emailOrId).trim())) {
        const id = Number(emailOrId);
        await (0, db_1.execute)('UPDATE shop_floor_operators SET photo_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [photoUrl || null, id]);
    }
    else {
        const cleanEmail = String(emailOrId).trim().toLowerCase();
        await (0, db_1.execute)('UPDATE shop_floor_operators SET photo_url = ?, updated_at = CURRENT_TIMESTAMP WHERE LOWER(work_email) = ?', [photoUrl || null, cleanEmail]);
    }
}
async function getStockProductMirror() {
    const rows = await (0, db_1.queryAll)(`SELECT product_id, product_name, available_qty, free_qty, forecast_qty,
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
async function upsertStockProductMirror(entries) {
    for (const entry of entries) {
        const params = [entry.productId, entry.productName, entry.availableQty, entry.freeQty, entry.forecastQty,
            entry.incomingQty, entry.outgoingQty, entry.warehouseId, entry.syncedAt, entry.syncStatus || 'current', entry.syncError || null];
        if ((0, db_1.getDatabaseDialect)() === 'mysql') {
            await (0, db_1.execute)(`INSERT INTO stock_product_mirror (product_id, product_name, available_qty, free_qty, forecast_qty, incoming_qty, outgoing_qty, warehouse_id, synced_at, sync_status, sync_error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE product_name=VALUES(product_name), available_qty=VALUES(available_qty), free_qty=VALUES(free_qty), forecast_qty=VALUES(forecast_qty), incoming_qty=VALUES(incoming_qty), outgoing_qty=VALUES(outgoing_qty), warehouse_id=VALUES(warehouse_id), synced_at=VALUES(synced_at), sync_status=VALUES(sync_status), sync_error=VALUES(sync_error)`, params);
        }
        else {
            await (0, db_1.execute)(`INSERT INTO stock_product_mirror (product_id, product_name, available_qty, free_qty, forecast_qty, incoming_qty, outgoing_qty, warehouse_id, synced_at, sync_status, sync_error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(product_id) DO UPDATE SET product_name=excluded.product_name, available_qty=excluded.available_qty, free_qty=excluded.free_qty, forecast_qty=excluded.forecast_qty, incoming_qty=excluded.incoming_qty, outgoing_qty=excluded.outgoing_qty, warehouse_id=excluded.warehouse_id, synced_at=excluded.synced_at, sync_status=excluded.sync_status, sync_error=excluded.sync_error, updated_at=CURRENT_TIMESTAMP`, params);
        }
    }
}
async function removeStockProductsNotIn(productIds) {
    if (!productIds.length) {
        await (0, db_1.execute)(`DELETE FROM stock_product_mirror`);
        return;
    }
    const placeholders = productIds.map(() => '?').join(', ');
    await (0, db_1.execute)(`DELETE FROM stock_product_mirror WHERE product_id NOT IN (${placeholders})`, productIds);
}
async function updateStockProductMirrorQuantity(productId, availableQty, productName) {
    await (0, db_1.execute)(`UPDATE stock_product_mirror SET available_qty = ?, free_qty = ?, product_name = COALESCE(?, product_name), sync_status = 'current', sync_error = NULL, synced_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE product_id = ?`, [availableQty, availableQty, productName || null, productId]);
}
async function markStockProductMirrorSyncFailed(message) {
    await (0, db_1.execute)(`UPDATE stock_product_mirror SET sync_status = 'failed', sync_error = ?, updated_at = CURRENT_TIMESTAMP`, [message.slice(0, 1000)]);
}
async function getCustomerPartnerMirror(limit = 1000) {
    const rows = await (0, db_1.queryAll)(`SELECT partner_id, name, email, phone, ref, active, synced_at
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
async function searchCustomerPartnerMirror(searchTerm, limit = 50) {
    const trimmed = String(searchTerm || '').trim();
    if (!trimmed) {
        return getCustomerPartnerMirror(limit);
    }
    const pattern = `%${trimmed}%`;
    const rows = await (0, db_1.queryAll)(`SELECT partner_id, name, email, phone, ref, active, synced_at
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
async function upsertCustomerPartnerMirror(entries) {
    const filtered = entries.filter((e) => e && e.partnerId !== 350 && String(e.name || '').trim().toUpperCase() !== 'URBAN VIBE 2');
    if (!filtered.length)
        return;
    for (const entry of filtered) {
        const activeVal = entry.active === false ? 0 : 1;
        const params = [entry.partnerId, entry.name, entry.email || null, entry.phone || null, entry.ref || null, activeVal, entry.syncedAt || null];
        if ((0, db_1.getDatabaseDialect)() === 'mysql') {
            await (0, db_1.execute)(`INSERT INTO customer_partner_mirror (partner_id, name, email, phone, ref, active, synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE name=VALUES(name), email=VALUES(email), phone=VALUES(phone), ref=VALUES(ref), active=VALUES(active), synced_at=VALUES(synced_at)`, params);
        }
        else {
            await (0, db_1.execute)(`INSERT INTO customer_partner_mirror (partner_id, name, email, phone, ref, active, synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(partner_id) DO UPDATE SET name=excluded.name, email=excluded.email, phone=excluded.phone, ref=excluded.ref, active=excluded.active, synced_at=excluded.synced_at, updated_at=CURRENT_TIMESTAMP`, params);
        }
    }
}
async function getCustomerPartnerMirrorCount() {
    const row = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM customer_partner_mirror WHERE active = 1`);
    return Number(row?.count || 0);
}
async function getCustomerPartnerMirrorLastSyncedAt() {
    const row = await (0, db_1.queryOne)(`SELECT MAX(synced_at) as synced_at FROM customer_partner_mirror`);
    return formatDbDateString(row?.synced_at);
}
function mapStaffOnboardingApplication(row) {
    return {
        id: String(row.id), fullName: String(row.full_name), personalEmail: String(row.personal_email),
        mobilePhone: String(row.mobile_phone), payload: (0, helpers_1.safeJsonParse)(row.payload_json, {}),
        odooApplicantId: row.odoo_applicant_id == null ? null : Number(row.odoo_applicant_id),
        odooEmployeeId: row.odoo_employee_id == null ? null : Number(row.odoo_employee_id),
        status: row.status, errorMessage: row.error_message ? String(row.error_message) : null,
        submittedAt: row.submitted_at instanceof Date ? row.submitted_at.toISOString() : String(row.submitted_at),
        reviewedAt: row.reviewed_at instanceof Date ? row.reviewed_at.toISOString() : row.reviewed_at ? String(row.reviewed_at) : null,
        reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
    };
}
async function createStaffOnboardingApplication(input) {
    await (0, db_1.execute)(`INSERT INTO staff_onboarding_applications (id, full_name, personal_email, mobile_phone, payload_json, status)
    VALUES (?, ?, ?, ?, ?, 'syncing')`, [input.id, input.payload.fullName, input.payload.personalEmail, input.payload.mobilePhone, JSON.stringify(input.payload)]);
}
async function updateStaffOnboardingSync(id, odooApplicantId, errorMessage) {
    const normalizedApplicantId = Number(odooApplicantId);
    const validApplicantId = Number.isSafeInteger(normalizedApplicantId) && normalizedApplicantId > 0 ? normalizedApplicantId : null;
    await (0, db_1.execute)(`UPDATE staff_onboarding_applications SET odoo_applicant_id = ?, status = ?, error_message = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [validApplicantId, validApplicantId ? 'pending' : 'sync_failed', errorMessage || null, id]);
}
async function importStaffOnboardingApplication(input) {
    const params = [input.id, input.payload.fullName, input.payload.personalEmail, input.payload.mobilePhone, JSON.stringify(input.payload), input.odooApplicantId];
    if ((0, db_1.getDatabaseDialect)() === 'mysql') {
        await (0, db_1.execute)(`INSERT INTO staff_onboarding_applications (id, full_name, personal_email, mobile_phone, payload_json, odoo_applicant_id, status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending') ON DUPLICATE KEY UPDATE full_name=VALUES(full_name), personal_email=VALUES(personal_email), mobile_phone=VALUES(mobile_phone), payload_json=VALUES(payload_json), updated_at=CURRENT_TIMESTAMP`, params);
    }
    else {
        await (0, db_1.execute)(`INSERT INTO staff_onboarding_applications (id, full_name, personal_email, mobile_phone, payload_json, odoo_applicant_id, status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending') ON CONFLICT(odoo_applicant_id) DO UPDATE SET full_name=excluded.full_name, personal_email=excluded.personal_email, mobile_phone=excluded.mobile_phone, payload_json=excluded.payload_json, updated_at=CURRENT_TIMESTAMP`, params);
    }
}
async function getStaffOnboardingApplications() {
    const rows = await (0, db_1.queryAll)(`SELECT * FROM staff_onboarding_applications
    ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approval_failed' THEN 1 WHEN 'sync_failed' THEN 2 WHEN 'approving' THEN 3 ELSE 4 END, submitted_at DESC`);
    return rows.map(mapStaffOnboardingApplication);
}
async function getStaffOnboardingApplication(id) {
    const row = await (0, db_1.queryOne)('SELECT * FROM staff_onboarding_applications WHERE id = ?', [id]);
    return row ? mapStaffOnboardingApplication(row) : null;
}
async function beginStaffOnboardingApproval(id) {
    const result = await (0, db_1.execute)(`UPDATE staff_onboarding_applications SET status = 'approving', error_message = NULL, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status IN ('pending', 'approval_failed')`, [id]);
    return result.affectedRows > 0;
}
async function finishStaffOnboardingApproval(id, input) {
    await (0, db_1.execute)(`UPDATE staff_onboarding_applications SET status = ?, odoo_employee_id = COALESCE(?, odoo_employee_id), error_message = ?, reviewed_at = ?, reviewed_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [input.employeeId ? 'approved' : 'approval_failed', input.employeeId || null, input.errorMessage || null, (0, dateTime_1.appDateTime)(), input.reviewedBy, id]);
}
async function createBoardIntakeQueueEntry(input) {
    const now = (0, dateTime_1.appDateTime)();
    const arrivalDate = input.arrivalDate || now.slice(0, 10);
    const isPurchase = input.isPurchase ? 1 : 0;
    const purchaseOrderReference = input.purchaseOrderReference || null;
    const noBackorder = input.noBackorder ? 1 : 0;
    await (0, db_1.execute)(`INSERT INTO board_intake_queue (id, product_id, product_name, partner_id, customer_name, quantity, actor_name, actor_email, vehicle_registration, arrival_date, arrival_time, gate, is_purchase, purchase_order_reference, no_backorder, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`, [input.id, input.productId, input.productName, input.partnerId, input.customerName, input.quantity, input.actorName, input.actorEmail || null, input.vehicleRegistration || null, arrivalDate, input.arrivalTime || null, input.gate || null, isPurchase, purchaseOrderReference, noBackorder, now, now]);
}
async function updateBoardIntakeQueueEntry(id, input) {
    const retryDelayMinutes = input.status === 'failed' ? 1 : 0;
    const sets = [
        'status = ?',
        'odoo_stock_quantity = COALESCE(?, odoo_stock_quantity)',
        'error_message = ?',
        "synced_at = CASE WHEN ? = 'synced' THEN CURRENT_TIMESTAMP ELSE synced_at END",
        `next_retry_at = CASE WHEN ? = 'failed' THEN ${(0, db_1.getDatabaseDialect)() === 'mysql' ? 'DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ? MINUTE)' : "datetime(CURRENT_TIMESTAMP, '+' || ? || ' minutes')"} ELSE NULL END`,
        'updated_at = CURRENT_TIMESTAMP',
    ];
    const params = [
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
    await (0, db_1.execute)(`UPDATE board_intake_queue SET ${sets.join(', ')} WHERE id = ?`, params);
}
async function matchBoardIntakeQueueEntryClient(input) {
    await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN matched_at VARCHAR(50) NULL`).catch(() => { });
    await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN matched_by VARCHAR(255) NULL`).catch(() => { });
    const now = (0, dateTime_1.appDateTime)();
    await (0, db_1.execute)(`UPDATE board_intake_queue
     SET partner_id = ?, customer_name = ?, matched_by = ?, matched_at = ?,
         status = CASE WHEN status = 'synced' THEN 'synced' ELSE 'pending' END,
         retry_count = CASE WHEN status = 'synced' THEN retry_count ELSE 0 END,
         next_retry_at = NULL,
         error_message = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`, [input.partnerId, input.customerName, input.matchedBy, now, input.id]);
}
function buildBoardIntakeDateCondition(filterDate) {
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
async function getRecentBoardIntakeQueueEntries(limit = 12, offset = 0, filterDate, search) {
    const { whereClause: dateWhere, filterParams: dateParams } = buildBoardIntakeDateCondition(filterDate);
    const conditions = [];
    const filterParams = [...dateParams];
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
        return await (0, db_1.queryAll)(query, [...filterParams, Math.max(1, Math.min(50, limit)), Math.max(0, offset)]);
    }
    catch (_error) {
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN vehicle_registration VARCHAR(100) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN arrival_date VARCHAR(50) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN arrival_time VARCHAR(50) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN gate VARCHAR(50) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN is_purchase INTEGER DEFAULT 0`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN purchase_order_reference VARCHAR(100) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN no_backorder INTEGER NOT NULL DEFAULT 0`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN matched_at VARCHAR(50) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN matched_by VARCHAR(255) NULL`).catch(() => { });
        return (0, db_1.queryAll)(query, [...filterParams, Math.max(1, Math.min(50, limit)), Math.max(0, offset)]);
    }
}
async function countBoardIntakeQueueEntries(filterDate, search) {
    const { whereClause: dateWhere, filterParams: dateParams } = buildBoardIntakeDateCondition(filterDate);
    const conditions = [];
    const filterParams = [...dateParams];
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
        const row = await (0, db_1.queryOne)(`SELECT COUNT(*) as total FROM board_intake_queue ${whereClause}`, filterParams);
        return Number(row?.total || 0);
    }
    catch {
        return 0;
    }
}
async function getContinuousBoardIntakeLogs(options) {
    const limit = Math.max(1, Math.min(1000, Number(options?.limit || 500)));
    const offset = Math.max(0, Number(options?.offset || 0));
    const conditions = [];
    const params = [];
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
        return await (0, db_1.queryAll)(query, [...params, limit, offset]);
    }
    catch (_err) {
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN vehicle_registration VARCHAR(100) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN arrival_date VARCHAR(50) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN arrival_time VARCHAR(50) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN gate VARCHAR(50) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN is_purchase INTEGER DEFAULT 0`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN purchase_order_reference VARCHAR(100) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN matched_at VARCHAR(50) NULL`).catch(() => { });
        await (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN matched_by VARCHAR(255) NULL`).catch(() => { });
        return (0, db_1.queryAll)(query, [...params, limit, offset]).catch(() => []);
    }
}
async function getBoardIntakeQueueDateCounts(todayDate, yesterdayDate, selectedDate) {
    const todayStart = `${todayDate} 00:00:00`;
    const todayEnd = `${todayDate} 23:59:59`;
    const yestStart = `${yesterdayDate} 00:00:00`;
    const yestEnd = `${yesterdayDate} 23:59:59`;
    try {
        const row = await (0, db_1.queryOne)(`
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
        }
        else if (selectedDate === yesterdayDate) {
            selectedDateLogsCount = yesterdayLogsCount;
        }
        else if (selectedDate && selectedDate !== todayDate) {
            selectedDateLogsCount = await countBoardIntakeQueueEntries(selectedDate);
        }
        return { todayLogsCount, yesterdayLogsCount, selectedDateLogsCount };
    }
    catch {
        return { todayLogsCount: 0, yesterdayLogsCount: 0, selectedDateLogsCount: 0 };
    }
}
async function getBoardIntakeQueueEntry(id) {
    return (0, db_1.queryOne)('SELECT * FROM board_intake_queue WHERE id = ?', [id]);
}
async function findActiveBoardIntakeLogsByPartnerOrProduct(partnerId, productId) {
    if (productId) {
        return (0, db_1.queryAll)(`SELECT * FROM board_intake_queue
      WHERE partner_id = ? AND product_id = ? AND status IN ('pending', 'processing', 'synced') AND reverted_at IS NULL
      ORDER BY created_at DESC LIMIT 10`, [partnerId, productId]);
    }
    return (0, db_1.queryAll)(`SELECT * FROM board_intake_queue
    WHERE partner_id = ? AND status IN ('pending', 'processing', 'synced') AND reverted_at IS NULL
    ORDER BY created_at DESC LIMIT 10`, [partnerId]);
}
async function claimBoardIntakeRevert(id) {
    const result = await (0, db_1.execute)(`UPDATE board_intake_queue
    SET status = 'reverting', updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'synced' AND reverted_at IS NULL`, [id]);
    return result.affectedRows > 0;
}
async function finishBoardIntakeRevert(id, revertedBy, stockQuantity) {
    const entry = await getBoardIntakeQueueEntry(id);
    await (0, db_1.execute)(`UPDATE board_intake_queue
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
async function finishBoardIntakePartialRevert(id, remainingQuantity, stockQuantity) {
    await (0, db_1.execute)(`UPDATE board_intake_queue
    SET status = 'synced', quantity = ?, odoo_stock_quantity = ?, error_message = NULL, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'reverting'`, [remainingQuantity, stockQuantity, id]);
}
async function releaseBoardIntakeRevert(id, errorMessage) {
    await (0, db_1.execute)(`UPDATE board_intake_queue
    SET status = 'synced', error_message = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'reverting'`, [errorMessage, id]);
}
async function claimBoardIntakeQueueEntry(id) {
    const result = await (0, db_1.execute)(`UPDATE board_intake_queue
    SET status = 'processing', retry_count = retry_count + 1, last_attempt_at = CURRENT_TIMESTAMP,
        next_retry_at = NULL, error_message = NULL, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status IN ('pending', 'failed')`, [id]);
    return result.affectedRows > 0;
}
async function getDueBoardIntakeQueueEntries(limit = 15) {
    return (0, db_1.queryAll)(`SELECT * FROM board_intake_queue
    WHERE ((status = 'pending')
       OR (status = 'failed' AND retry_count < 20 AND (next_retry_at IS NULL OR next_retry_at <= CURRENT_TIMESTAMP))
       OR (status = 'processing' AND updated_at < ${(0, db_1.getDatabaseDialect)() === 'mysql' ? 'DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 2 MINUTE)' : "datetime(CURRENT_TIMESTAMP, '-2 minutes')"}))
      AND partner_id > 0
      AND customer_name != 'Pending Client Matching'
    ORDER BY 
      CASE WHEN status = 'pending' THEN 0 WHEN status = 'processing' THEN 1 ELSE 2 END ASC,
      created_at ASC
    LIMIT ?`, [Math.max(1, Math.min(25, limit))]);
}
async function releaseStaleBoardIntakeQueueEntry(id) {
    await (0, db_1.execute)(`UPDATE board_intake_queue SET status = 'failed', next_retry_at = CURRENT_TIMESTAMP,
    error_message = COALESCE(error_message, 'Previous synchronization attempt was interrupted.'), updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'processing'`, [id]);
}
async function getBoardIntakeLoggingReport(startDate, endDate, reportingStartDate) {
    const effectiveStartDate = (0, shopFloorReporting_1.clampShopFloorReportingDate)(startDate, reportingStartDate);
    const effectiveEndDate = (0, shopFloorReporting_1.clampShopFloorReportingDate)(endDate, reportingStartDate);
    const rows = await (0, db_1.queryAll)(`SELECT actor_name, actor_email, quantity, status, reverted_at, created_at
      FROM board_intake_queue
      WHERE created_at >= ? AND created_at <= ?
      ORDER BY created_at ASC`, [`${effectiveStartDate} 00:00:00`, `${effectiveEndDate} 23:59:59`]);
    const byOperator = new Map();
    rows.forEach((row) => {
        const email = String(row.actor_email || '').trim().toLowerCase();
        const name = String(row.actor_name || email || 'Unknown operator').trim();
        if ((0, shopFloorReporting_1.isExcludedFromBoardLogs)({ name, email }))
            return;
        const key = email || name.toLowerCase();
        const item = byOperator.get(key) || { name, email, records: 0, boards: 0, synced: 0, failed: 0, reverted: 0, pending: 0, lastLoggedAt: row.created_at };
        item.records += 1;
        const isReverted = Boolean(row.reverted_at || row.status === 'reverted' || row.status === 'reverting');
        if (isReverted) {
            item.reverted += 1;
        }
        else {
            item.boards += Number(row.quantity || 0);
            if (row.status === 'synced')
                item.synced += 1;
            else if (row.status === 'failed')
                item.failed += 1;
            else
                item.pending += 1;
        }
        item.lastLoggedAt = row.created_at;
        byOperator.set(key, item);
    });
    return [...byOperator.values()].sort((a, b) => b.records - a.records || a.name.localeCompare(b.name));
}
async function getRecentBoardIntakeForAudit(limit = 500) {
    return (0, db_1.queryAll)(`SELECT id, product_id, product_name, partner_id, customer_name, quantity, status, created_at
     FROM board_intake_queue
     WHERE status IN ('pending', 'processing', 'synced')
     ORDER BY created_at DESC
     LIMIT ?`, [Math.max(1, limit)]);
}
async function getBoardIntakesForDailyReport(targetDate) {
    const dayStart = `${targetDate} 00:00:00`;
    const dayEnd = `${targetDate} 23:59:59`;
    return (0, db_1.queryAll)(`SELECT id, product_id, product_name, partner_id, customer_name, quantity,
            vehicle_registration, arrival_date, arrival_time, gate,
            is_purchase, purchase_order_reference, status, created_at,
            matched_at, matched_by, actor_name, actor_email
     FROM board_intake_queue
     WHERE (arrival_date = ? OR (arrival_date IS NULL AND created_at >= ? AND created_at <= ?))
       AND reverted_at IS NULL
       AND status != 'reverted'
     ORDER BY created_at ASC`, [targetDate, dayStart, dayEnd]);
}
async function getActiveBoardIntakesInRange(startDate, endDate) {
    const rangeStart = `${startDate} 00:00:00`;
    const rangeEnd = `${endDate} 23:59:59`;
    return (0, db_1.queryAll)(`SELECT id, product_id, product_name, partner_id, customer_name, quantity,
            vehicle_registration, arrival_date, arrival_time, gate,
            is_purchase, purchase_order_reference, status, created_at, synced_at,
            actor_name, actor_email
     FROM board_intake_queue
     WHERE created_at >= ? AND created_at <= ?
       AND reverted_at IS NULL
       AND status != 'reverted'
     ORDER BY created_at ASC`, [rangeStart, rangeEnd]);
}
// ─── Shop Floor: Incidents & Assigned Items ──────────────────────────
function ensureShopFloorTables() {
    const dialect = (0, db_1.getDatabaseDialect)();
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
    (0, db_1.execute)(createIncidentsTable).catch(() => { });
    (0, db_1.execute)(createAssignedItemsTable).catch(() => { });
    (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN vehicle_registration VARCHAR(100) NULL`).catch(() => { });
    (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN arrival_date VARCHAR(50) NULL`).catch(() => { });
    (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN arrival_time VARCHAR(50) NULL`).catch(() => { });
    (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN gate VARCHAR(50) NULL`).catch(() => { });
    (0, db_1.execute)(`ALTER TABLE board_intake_queue ADD COLUMN no_backorder INTEGER NOT NULL DEFAULT 0`).catch(() => { });
    (0, db_1.execute)(`ALTER TABLE shop_floor_pending_processes ADD COLUMN no_backorder_closed INTEGER NOT NULL DEFAULT 0`).catch(() => { });
    if (dialect === 'mysql') {
        (0, db_1.execute)(`ALTER TABLE shop_floor_assigned_items ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1`).catch(() => { });
    }
    else {
        (0, db_1.execute)(`ALTER TABLE shop_floor_assigned_items ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1`).catch(() => { });
    }
}
ensureShopFloorTables();
async function getShopFloorIncidents(limit = 50) {
    const rows = await (0, db_1.queryAll)('SELECT * FROM shop_floor_incidents ORDER BY reported_at DESC LIMIT ?', [limit]);
    return rows.map(r => ({
        id: r.id, machineName: r.machine_name, description: r.description,
        reportedBy: r.reported_by, reportedAt: r.reported_at,
        status: (r.status === 'resolved' ? 'resolved' : 'open'),
        resolvedAt: r.resolved_at,
    }));
}
async function createShopFloorIncident(input) {
    const id = (0, uuid_1.v4)();
    const now = (0, dateTime_1.appDateTime)();
    await (0, db_1.execute)(`INSERT INTO shop_floor_incidents (id, machine_name, description, reported_by, reported_at, status)
     VALUES (?, ?, ?, ?, ?, 'open')`, [id, input.machineName, input.description || null, input.reportedBy || null, now]);
    return id;
}
async function resolveShopFloorIncident(id) {
    await (0, db_1.execute)(`UPDATE shop_floor_incidents SET status = 'resolved', resolved_at = ? WHERE id = ?`, [(0, dateTime_1.appDateTime)(), id]);
}
async function getShopFloorAssignedItems(employeeEmail) {
    const emails = Array.isArray(employeeEmail) ? employeeEmail : [employeeEmail];
    const normalizedEmails = emails.map((email) => String(email || '').trim().toLowerCase()).filter(Boolean);
    if (!normalizedEmails.length) {
        return [];
    }
    const placeholders = normalizedEmails.map(() => '?').join(', ');
    const rows = await (0, db_1.queryAll)(`SELECT * FROM shop_floor_assigned_items WHERE LOWER(TRIM(employee_email)) IN (${placeholders}) ORDER BY assigned_date DESC`, normalizedEmails);
    return rows.map(r => ({
        id: r.id, employeeEmail: r.employee_email, itemName: r.item_name,
        assignedDate: r.assigned_date, quantity: Number(r.quantity || 1), notes: r.notes,
    }));
}
async function assignShopFloorItem(input) {
    const id = (0, uuid_1.v4)();
    const dateStr = input.assignedDate || (0, dateTime_1.appDateTime)().slice(0, 10);
    const quantity = Number.isFinite(input.quantity) && Number(input.quantity) > 0 ? Math.floor(Number(input.quantity)) : 1;
    const email = String(input.employeeEmail || '').trim().toLowerCase();
    await (0, db_1.execute)(`INSERT INTO shop_floor_assigned_items (id, employee_email, item_name, assigned_date, quantity, notes)
     VALUES (?, ?, ?, ?, ?, ?)`, [id, email, input.itemName, dateStr, quantity, input.notes || null]);
    return id;
}
const DEFAULT_SHOP_FLOOR_FEATURE_FLAGS = {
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
let cachedFeatureFlags = null;
async function getShopFloorFeatureFlags() {
    const now = Date.now();
    if (cachedFeatureFlags && cachedFeatureFlags.freshUntil > now) {
        return cachedFeatureFlags.data;
    }
    const rows = await (0, db_1.queryAll)('SELECT feature_key, enabled FROM shop_floor_feature_flags');
    const flags = { ...DEFAULT_SHOP_FLOOR_FEATURE_FLAGS };
    rows.forEach((row) => {
        if (Object.prototype.hasOwnProperty.call(flags, row.feature_key)) {
            flags[row.feature_key] = Boolean(row.enabled);
        }
    });
    cachedFeatureFlags = { data: flags, freshUntil: now + 30 * 1000 };
    return flags;
}
async function saveShopFloorFeatureFlags(flags) {
    cachedFeatureFlags = null;
    for (const [featureKey, enabled] of Object.entries(flags)) {
        const existing = await (0, db_1.queryOne)('SELECT feature_key FROM shop_floor_feature_flags WHERE feature_key = ?', [featureKey]);
        if (existing) {
            await (0, db_1.execute)('UPDATE shop_floor_feature_flags SET enabled = ?, updated_at = ? WHERE feature_key = ?', [enabled ? 1 : 0, (0, dateTime_1.appDateTime)(), featureKey]);
        }
        else {
            await (0, db_1.execute)('INSERT INTO shop_floor_feature_flags (feature_key, enabled, updated_at) VALUES (?, ?, ?)', [featureKey, enabled ? 1 : 0, (0, dateTime_1.appDateTime)()]);
        }
    }
}
async function getShopFloorDashboardSnapshot(email) {
    const normalized = email.trim().toLowerCase();
    const row = await (0, db_1.queryOne)('SELECT payload, synced_at FROM shop_floor_dashboard_snapshots WHERE user_email = ?', [normalized]);
    if (!row || !row.payload)
        return null;
    try {
        const data = JSON.parse(row.payload);
        return { data, syncedAt: row.synced_at };
    }
    catch (_e) {
        return null;
    }
}
async function saveShopFloorDashboardSnapshot(email, data) {
    const normalized = email.trim().toLowerCase();
    const payload = JSON.stringify(data);
    const now = (0, dateTime_1.appDateTime)();
    const dialect = await (0, db_1.getDatabaseDialect)();
    if (dialect === 'mysql') {
        await (0, db_1.execute)(`
        INSERT INTO shop_floor_dashboard_snapshots (user_email, payload, synced_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          payload = VALUES(payload),
          synced_at = VALUES(synced_at),
          updated_at = VALUES(updated_at)
      `, [normalized, payload, now, now]);
    }
    else {
        await (0, db_1.execute)(`
        INSERT INTO shop_floor_dashboard_snapshots (user_email, payload, synced_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_email) DO UPDATE SET
          payload = excluded.payload,
          synced_at = excluded.synced_at,
          updated_at = excluded.updated_at
      `, [normalized, payload, now, now]);
    }
}
async function getShopFloorSharedCache(cacheKey) {
    const row = await (0, db_1.queryOne)('SELECT payload, synced_at FROM shop_floor_shared_cache WHERE cache_key = ?', [cacheKey]);
    if (!row || !row.payload)
        return null;
    try {
        const data = JSON.parse(row.payload);
        return { data, syncedAt: row.synced_at };
    }
    catch (_e) {
        return null;
    }
}
async function saveShopFloorSharedCache(cacheKey, data) {
    const payload = JSON.stringify(data);
    const now = (0, dateTime_1.appDateTime)();
    const dialect = await (0, db_1.getDatabaseDialect)();
    if (dialect === 'mysql') {
        await (0, db_1.execute)(`
        INSERT INTO shop_floor_shared_cache (cache_key, payload, synced_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          payload = VALUES(payload),
          synced_at = VALUES(synced_at),
          updated_at = VALUES(updated_at)
      `, [cacheKey, payload, now, now]);
    }
    else {
        await (0, db_1.execute)(`
        INSERT INTO shop_floor_shared_cache (cache_key, payload, synced_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          payload = excluded.payload,
          synced_at = excluded.synced_at,
          updated_at = excluded.updated_at
      `, [cacheKey, payload, now, now]);
    }
}
async function deleteShopFloorSharedCache(cacheKey) {
    await (0, db_1.execute)('DELETE FROM shop_floor_shared_cache WHERE cache_key = ?', [cacheKey]);
}
async function deleteShopFloorSharedCachePrefix(prefix) {
    await (0, db_1.execute)('DELETE FROM shop_floor_shared_cache WHERE cache_key LIKE ?', [`${prefix}%`]);
}
async function deleteShopFloorDashboardSnapshot(email) {
    if (email) {
        const normalized = email.trim().toLowerCase();
        await (0, db_1.execute)('DELETE FROM shop_floor_dashboard_snapshots WHERE user_email = ?', [normalized]);
    }
    else {
        await (0, db_1.execute)('DELETE FROM shop_floor_dashboard_snapshots', []);
    }
}
let cachedPendingProcesses = null;
function invalidatePendingShopFloorProcessesCache() {
    cachedPendingProcesses = null;
}
async function getPendingShopFloorProcesses(filters) {
    const isDefaultQuery = !filters?.partnerId && !filters?.processType && (!filters?.status || filters?.status === 'pending');
    const now = Date.now();
    if (isDefaultQuery && cachedPendingProcesses && cachedPendingProcesses.freshUntil > now) {
        return cachedPendingProcesses.data;
    }
    const conditions = [
        "mo_name NOT LIKE 'VA/%'",
        "partner_name != 'URBAN VIBE 2'",
        "partner_id != 350",
    ];
    const params = [];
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
    }
    else {
        conditions.push("status = 'pending'");
    }
    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await (0, db_1.queryAll)(`SELECT * FROM shop_floor_pending_processes ${whereClause} ORDER BY created_at DESC`, params);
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
async function getPendingShopFloorProcessesCount(status = 'pending') {
    const row = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM shop_floor_pending_processes 
     WHERE status = ? AND mo_name NOT LIKE 'VA/%' AND partner_name != 'URBAN VIBE 2' AND partner_id != 350`, [status]);
    return Number(row?.count || 0);
}
async function upsertPendingShopFloorProcesses(records) {
    if (!records.length)
        return;
    invalidatePendingShopFloorProcessesCache();
    const now = (0, dateTime_1.appDateTime)();
    for (const rec of records) {
        const existing = await (0, db_1.queryOne)('SELECT id, status, qty_missing, qty_reserved, qty_needed, loaded_at, loaded_by, partner_id, partner_name, no_backorder_closed FROM shop_floor_pending_processes WHERE mo_id = ? AND product_id = ?', [rec.mo_id, rec.product_id]);
        if (existing) {
            const qtyChanged = Math.abs(Number(rec.qty_needed || 0) - Number(existing.qty_needed || 0)) > 0.001;
            const qtyIncreased = Number(rec.qty_needed || 0) > Number(existing.qty_needed || 0) + 0.001;
            const isClosedNoBackorder = Boolean(existing.no_backorder_closed) && !qtyIncreased;
            // Only protect 'loaded' status if an operator actively logged boards very recently (within 2 minutes) AND quantity hasn't changed
            const recentlyLoaded = Boolean(!qtyChanged &&
                (existing.status === 'loaded' || existing.status === 'synced') &&
                existing.loaded_at &&
                (Date.now() - new Date(existing.loaded_at).getTime() < 2 * 60 * 1000));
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
            await (0, db_1.execute)(`UPDATE shop_floor_pending_processes
         SET mo_name = ?, origin = ?, partner_id = ?, partner_name = ?,
             product_name = ?, qty_needed = ?, qty_reserved = ?, qty_missing = ?,
             status = ?, no_backorder_closed = ?, loaded_at = ?, loaded_by = ?, is_mo_closed = ?,
             last_synced_at = ?, updated_at = ?
         WHERE id = ?`, [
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
            ]);
        }
        else {
            const id = rec.id || (0, uuid_1.v4)();
            await (0, db_1.execute)(`INSERT INTO shop_floor_pending_processes (
           id, process_type, mo_id, mo_name, origin, partner_id, partner_name,
           product_id, product_name, qty_needed, qty_reserved, qty_missing,
           status, no_backorder_closed, loaded_at, loaded_by, is_mo_closed, last_synced_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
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
            ]);
        }
    }
}
async function markPendingShopFloorProcessesLoaded(filters) {
    invalidatePendingShopFloorProcessesCache();
    let pendingRows = [];
    if (filters.moId) {
        pendingRows = await (0, db_1.queryAll)(`SELECT * FROM shop_floor_pending_processes
       WHERE mo_id = ? AND product_id = ? AND status = 'pending' AND qty_missing > 0
       ORDER BY created_at ASC`, [filters.moId, filters.productId]);
    }
    if (!pendingRows.length && filters.partnerId && filters.productId) {
        pendingRows = await (0, db_1.queryAll)(`SELECT * FROM shop_floor_pending_processes
       WHERE partner_id = ? AND product_id = ? AND status = 'pending' AND qty_missing > 0
       ORDER BY created_at ASC`, [filters.partnerId, filters.productId]);
    }
    // If no rows matched by exact IDs, fallback to resilient matching by normalized customer name and product name
    if (!pendingRows.length && (filters.customerName || filters.productName)) {
        const cleanCustomer = (filters.customerName || '').trim().toLowerCase();
        const cleanProduct = (filters.productName || '').trim().toLowerCase();
        const allPending = await (0, db_1.queryAll)(`SELECT * FROM shop_floor_pending_processes WHERE status = 'pending' AND qty_missing > 0 ORDER BY created_at ASC`, []);
        pendingRows = allPending.filter((row) => {
            const rowCust = String(row.partner_name || '').trim().toLowerCase();
            const rowProd = String(row.product_name || '').trim().toLowerCase();
            const custMatch = Boolean(cleanCustomer && (rowCust.includes(cleanCustomer) || cleanCustomer.includes(rowCust)));
            const prodMatch = Boolean(cleanProduct && (rowProd.includes(cleanProduct) || cleanProduct.includes(rowProd)));
            return ((custMatch && prodMatch) ||
                (filters.productId > 0 && row.product_id === filters.productId && custMatch) ||
                (filters.partnerId > 0 && row.partner_id === filters.partnerId && prodMatch));
        });
    }
    let remaining = filters.quantity;
    const isNoBackorder = Boolean(filters.noBackorder);
    const updated = [];
    const now = (0, dateTime_1.appDateTime)();
    for (const row of pendingRows) {
        if (remaining <= 0)
            break;
        const missing = Number(row.qty_missing || 0);
        const applied = Math.min(remaining, missing);
        remaining -= applied;
        const newMissing = isNoBackorder ? 0 : (missing - applied);
        const newReserved = Number(row.qty_reserved || 0) + applied;
        const isFullyLoaded = newMissing <= 0;
        const newStatus = isFullyLoaded ? 'loaded' : 'pending';
        const noBackorderClosed = isNoBackorder ? 1 : (row.no_backorder_closed ? 1 : 0);
        await (0, db_1.execute)(`UPDATE shop_floor_pending_processes
       SET qty_reserved = ?, qty_missing = ?, status = ?, no_backorder_closed = ?,
           loaded_at = ?, loaded_by = ?, updated_at = ?
       WHERE id = ?`, [
            newReserved,
            newMissing,
            newStatus,
            noBackorderClosed,
            isFullyLoaded ? now : row.loaded_at,
            isFullyLoaded ? filters.loadedBy : row.loaded_by,
            now,
            row.id,
        ]);
        updated.push({
            ...row,
            qty_reserved: newReserved,
            qty_missing: newMissing,
            status: newStatus,
            no_backorder_closed: Boolean(noBackorderClosed),
            loaded_at: isFullyLoaded ? now : row.loaded_at,
            loaded_by: isFullyLoaded ? filters.loadedBy : row.loaded_by,
            updated_at: now,
        });
    }
    return updated;
}
async function reconcilePendingProcessesWithBoardLogs() {
    // Safe no-op or strictly non-reverted recent logs to prevent wiping active shortage cards
    return 0;
}
async function deleteStaleCompletedProcesses(olderThanDays = 7) {
    const cutoff = (0, dateTime_1.appDateTimeFromNow)(-olderThanDays * 24 * 60 * 60 * 1000);
    await (0, db_1.execute)(`DELETE FROM shop_floor_pending_processes
     WHERE status IN ('loaded', 'synced') AND updated_at < ?`, [cutoff]);
}
async function unmarkPendingShopFloorProcessesLoaded(filters) {
    invalidatePendingShopFloorProcessesCache();
    let loadedRows = await (0, db_1.queryAll)(`SELECT * FROM shop_floor_pending_processes
     WHERE partner_id = ? AND product_id = ? AND (status = 'loaded' OR qty_reserved > 0)
     ORDER BY updated_at DESC`, [filters.partnerId, filters.productId]);
    if (!loadedRows.length && (filters.customerName || filters.productName)) {
        const cleanCustomer = (filters.customerName || '').trim().toLowerCase();
        const cleanProduct = (filters.productName || '').trim().toLowerCase();
        const allRows = await (0, db_1.queryAll)(`SELECT * FROM shop_floor_pending_processes WHERE (status = 'loaded' OR qty_reserved > 0) ORDER BY updated_at DESC`, []);
        loadedRows = allRows.filter((row) => {
            const rowCust = String(row.partner_name || '').trim().toLowerCase();
            const rowProd = String(row.product_name || '').trim().toLowerCase();
            const custMatch = Boolean(cleanCustomer && (rowCust.includes(cleanCustomer) || cleanCustomer.includes(rowCust)));
            const prodMatch = Boolean(cleanProduct && (rowProd.includes(cleanProduct) || cleanProduct.includes(rowProd)));
            return ((custMatch && prodMatch) ||
                (filters.productId > 0 && row.product_id === filters.productId && custMatch) ||
                (filters.partnerId > 0 && row.partner_id === filters.partnerId && prodMatch));
        });
    }
    let remaining = filters.quantity;
    const updated = [];
    const now = (0, dateTime_1.appDateTime)();
    for (const row of loadedRows) {
        if (remaining <= 0)
            break;
        const reserved = Number(row.qty_reserved || 0);
        const effectiveAvailable = reserved > 0 ? reserved : Math.max(1, Number(row.qty_needed || remaining) - Number(row.qty_missing || 0));
        const toUnload = Math.min(remaining, effectiveAvailable);
        if (toUnload <= 0)
            continue;
        remaining -= toUnload;
        const newReserved = Math.max(0, reserved - toUnload);
        const newMissing = Math.max(Number(row.qty_missing || 0) + toUnload, Number(row.qty_needed || toUnload));
        await (0, db_1.execute)(`UPDATE shop_floor_pending_processes
       SET qty_reserved = ?, qty_missing = ?, status = 'pending', no_backorder_closed = 0,
           loaded_at = NULL, loaded_by = NULL, updated_at = ?
       WHERE id = ?`, [newReserved, newMissing, now, row.id]);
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
async function getActiveBoardIntakeLogs() {
    return (0, db_1.queryAll)(`SELECT id, partner_id, customer_name, product_id, product_name, quantity,
            actor_name, actor_email, gate, vehicle_registration, arrival_date, arrival_time, created_at
     FROM board_intake_queue
     WHERE status IN ('synced', 'processing', 'pending')
       AND reverted_at IS NULL
       AND status NOT IN ('reverted', 'reverting')`, []);
}
async function getLoadedShopFloorPendingProcesses() {
    return (0, db_1.queryAll)(`SELECT id, mo_id, mo_name, origin, partner_id, partner_name, product_id, product_name,
            qty_needed, qty_reserved, qty_missing, status
     FROM shop_floor_pending_processes
     WHERE status = 'loaded' OR qty_missing = 0 OR qty_reserved >= qty_needed`, []);
}
async function pruneStalePendingProcessesForActiveMos(activeMoIds, validKeys, poCoveredKeys = [], cancelledMoIds = []) {
    invalidatePendingShopFloorProcessesCache();
    await (0, db_1.execute)(`DELETE FROM shop_floor_pending_processes WHERE mo_name LIKE 'VA/%' OR partner_name = 'URBAN VIBE 2' OR partner_id = 350`, []);
    if (cancelledMoIds.length > 0) {
        const placeholders = cancelledMoIds.map(() => '?').join(', ');
        await (0, db_1.execute)(`DELETE FROM shop_floor_pending_processes WHERE mo_id IN (${placeholders})`, cancelledMoIds);
    }
    const existingPending = await (0, db_1.queryAll)(`SELECT id, mo_id, mo_name, origin, product_id, partner_id, partner_name, product_name, qty_needed, is_mo_closed
     FROM shop_floor_pending_processes WHERE status = 'pending'`);
    if (!existingPending.length)
        return;
    // Load all active (non-reverted) board intake history logs
    const activeLogs = await getActiveBoardIntakeLogs();
    const poCoveredKeySet = new Set(poCoveredKeys);
    const activeSet = new Set(activeMoIds);
    const validKeySet = new Set(validKeys);
    const cancelledMoSet = new Set(cancelledMoIds);
    const idsToDelete = [];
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
            const custMatch = Boolean((rowPid > 0 && logPid > 0 && rowPid === logPid) ||
                (cleanCustomer && (logCust.includes(cleanCustomer) || cleanCustomer.includes(logCust))));
            const prodMatch = Boolean((rowProdId > 0 && logProdId > 0 && rowProdId === logProdId) ||
                (cleanProduct && (logProd.includes(cleanProduct) || cleanProduct.includes(logProd))));
            return custMatch && prodMatch;
        });
        const hasMatchingHistoryLog = matchingLogs.length > 0;
        const isMoClosed = !activeSet.has(row.mo_id);
        // RULE: "make sure that a board log request under add stock area only disappears if a history log that matches it appears"
        // If NO matching history log exists in board_intake_queue, it must NEVER be deleted,
        // even if the MO closed in Odoo shop floor or used another person's stock!
        if (!hasMatchingHistoryLog) {
            if (isMoClosed && !row.is_mo_closed) {
                await (0, db_1.execute)(`UPDATE shop_floor_pending_processes SET is_mo_closed = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [row.id]);
            }
            else if (!isMoClosed && row.is_mo_closed) {
                await (0, db_1.execute)(`UPDATE shop_floor_pending_processes SET is_mo_closed = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [row.id]);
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
                await (0, db_1.execute)(`UPDATE shop_floor_pending_processes
           SET status = 'loaded',
               qty_needed = CASE WHEN qty_needed > ? THEN ? ELSE qty_needed END,
               qty_reserved = CASE WHEN qty_needed > ? THEN ? ELSE qty_reserved END,
               qty_missing = 0,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`, [totalLogged, totalLogged, totalLogged, totalLogged, row.id]);
            }
        }
        else {
            // Partial history log exists, but requirement is still unfulfilled!
            // If the MO was closed in Odoo, mark is_mo_closed = 1 so operators know work order closed without full stock logged
            if (isMoClosed && !row.is_mo_closed) {
                await (0, db_1.execute)(`UPDATE shop_floor_pending_processes SET is_mo_closed = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [row.id]);
            }
            else if (!isMoClosed && row.is_mo_closed) {
                await (0, db_1.execute)(`UPDATE shop_floor_pending_processes SET is_mo_closed = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [row.id]);
            }
        }
    }
    if (idsToDelete.length > 0) {
        for (const id of idsToDelete) {
            await (0, db_1.execute)('DELETE FROM shop_floor_pending_processes WHERE id = ?', [id]);
        }
    }
}
// ─── Cross-Company PO Logs (Tax Option: ETR moved to Company 3) ───────
async function upsertCrossCompanyPoLog(entry) {
    const targetCompanyId = entry.target_company_id ?? 3;
    const sourceCompanyId = entry.source_company_id ?? 1;
    const taxOption = entry.tax_option || 'ETR';
    const movedAt = entry.moved_at || new Date().toISOString().replace('T', ' ').slice(0, 19);
    const existing = await (0, db_1.queryOne)(`SELECT id FROM cross_company_po_logs WHERE source_po_id = ? AND target_company_id = ? LIMIT 1`, [entry.source_po_id, targetCompanyId]);
    if (existing) {
        await (0, db_1.execute)(`UPDATE cross_company_po_logs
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
       WHERE id = ?`, [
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
        ]);
        return existing.id;
    }
    const id = (0, crypto_1.randomUUID)();
    await (0, db_1.execute)(`INSERT INTO cross_company_po_logs (
       id, source_po_id, source_po_name, source_company_id, target_company_id,
       target_po_id, target_po_name, partner_id, partner_name, tax_option,
       amount_total, currency, source_state, target_state, origin,
       bill_id, bill_name, payment_id, payment_name, action, message, moved_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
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
    ]);
    return id;
}
async function getCrossCompanyPoLogs(options = {}) {
    const limit = Math.max(1, Math.min(200, options.limit ?? 50));
    const offset = Math.max(0, options.offset ?? 0);
    const targetCompanyId = options.targetCompanyId ?? 3;
    const search = options.search?.trim();
    if (search) {
        const term = `%${search}%`;
        return (0, db_1.queryAll)(`SELECT * FROM cross_company_po_logs
       WHERE target_company_id = ?
         AND (source_po_name LIKE ? OR target_po_name LIKE ? OR partner_name LIKE ? OR bill_name LIKE ? OR payment_name LIKE ?)
       ORDER BY moved_at DESC, created_at DESC
       LIMIT ? OFFSET ?`, [targetCompanyId, term, term, term, term, term, limit, offset]);
    }
    return (0, db_1.queryAll)(`SELECT * FROM cross_company_po_logs
     WHERE target_company_id = ?
     ORDER BY moved_at DESC, created_at DESC
     LIMIT ? OFFSET ?`, [targetCompanyId, limit, offset]);
}
async function getCrossCompanyPoLogsCount(options = {}) {
    const targetCompanyId = options.targetCompanyId ?? 3;
    const search = options.search?.trim();
    if (search) {
        const term = `%${search}%`;
        const row = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM cross_company_po_logs
       WHERE target_company_id = ?
         AND (source_po_name LIKE ? OR target_po_name LIKE ? OR partner_name LIKE ? OR bill_name LIKE ? OR payment_name LIKE ?)`, [targetCompanyId, term, term, term, term, term]);
        return Number(row?.count || 0);
    }
    const row = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM cross_company_po_logs WHERE target_company_id = ?`, [targetCompanyId]);
    return Number(row?.count || 0);
}
async function getCrossCompanyPoLogBySourcePoId(sourcePoId, targetCompanyId = 3) {
    return (0, db_1.queryOne)(`SELECT * FROM cross_company_po_logs WHERE source_po_id = ? AND target_company_id = ? LIMIT 1`, [sourcePoId, targetCompanyId]);
}
/**
 * Removes bogus rows that were logged from native Company 3 SO/MO POs
 * (which never had a Company 1 source PO) rather than true Company 1 -> Company 3 ETR PO transfers.
 */
async function purgeInvalidCrossCompanyPoLogs(targetCompanyId = 3) {
    await (0, db_1.execute)(`DELETE FROM cross_company_po_logs
     WHERE target_company_id = ?
       AND (
         source_state = 'unknown'
         OR (target_po_id IS NOT NULL AND source_po_id = target_po_id)
         OR source_po_name IS NULL
         OR source_po_name NOT LIKE 'P%'
       )`, [targetCompanyId]);
}
