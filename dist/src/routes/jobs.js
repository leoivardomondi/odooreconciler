"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractOdooWebhookPoId = extractOdooWebhookPoId;
const node_crypto_1 = require("node:crypto");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const express_1 = require("express");
const repositories_1 = require("../models/repositories");
const extractionService_1 = require("../services/extractionService");
const poJobSummaryAuditService_1 = require("../services/poJobSummaryAuditService");
const saleOrderInvoicePaymentReminderService_1 = require("../services/saleOrderInvoicePaymentReminderService");
const crossCompanySyncService_1 = require("../services/crossCompanySyncService");
const workOrderQuantityReconciliationService_1 = require("../services/workOrderQuantityReconciliationService");
const jobSummaryReminderService_1 = require("../services/jobSummaryReminderService");
const jobSummaryFastWatcherService_1 = require("../services/jobSummaryFastWatcherService");
const logService_1 = require("../services/logService");
const mpesaReviewNotificationService_1 = require("../services/mpesaReviewNotificationService");
const emailAutomationService_1 = require("../services/emailAutomationService");
const invoiceExtractionJobService_1 = require("../services/invoiceExtractionJobService");
const mpesaExtractionJobService_1 = require("../services/mpesaExtractionJobService");
const shopFloorTaskReminderService_1 = require("../services/shopFloorTaskReminderService");
const moStockShortageReportService_1 = require("../services/moStockShortageReportService");
const odooClient_1 = require("../services/odooClient");
const schedulerService_1 = require("../services/schedulerService");
const schedulerFailureAnalysisService_1 = require("../services/schedulerFailureAnalysisService");
const shopFloorPendingSyncService_1 = require("../services/shopFloorPendingSyncService");
const boardIntakeSyncService_1 = require("../services/boardIntakeSyncService");
const stockMirrorService_1 = require("../services/stockMirrorService");
const stockProcessingService_1 = require("../services/stockProcessingService");
const shopFloor_1 = require("./shopFloor");
const env_1 = require("../utils/env");
const helpers_1 = require("../utils/helpers");
const paths_1 = require("../utils/paths");
const router = (0, express_1.Router)();
const webhookLogPath = path_1.default.join(paths_1.storageDirectoryPath, 'webhook.log');
router.post('/jobs/retry-dead-letter/:type/:jobId', async (req, res) => {
    if (req.authUser?.role !== 'admin') {
        return res.status(403).json({ ok: false, error: 'Admin access is required.' });
    }
    const type = String(req.params.type || '').toLowerCase();
    const jobId = String(req.params.jobId || '').trim();
    if (!jobId || !['mpesa', 'invoice'].includes(type)) {
        return res.status(400).json({ ok: false, error: 'A valid job type and job ID are required.' });
    }
    try {
        if (type === 'mpesa') {
            await (0, repositories_1.retryMpesaExtractionJob)(jobId);
            (0, mpesaExtractionJobService_1.wakeMpesaExtractionJobWorker)();
        }
        else {
            await (0, repositories_1.retryInvoiceExtractionJob)(jobId);
            (0, invoiceExtractionJobService_1.wakeInvoiceExtractionJobWorker)();
        }
        return res.json({ ok: true, status: 'queued', jobId });
    }
    catch (error) {
        return res.status(500).json({ ok: false, error: error instanceof Error ? error.message : 'Could not retry job.' });
    }
});
async function isAuthorizedCronRequest(token) {
    const settings = await (0, repositories_1.getSettings)();
    const expectedToken = settings.scheduler.cronToken || env_1.env.SCHEDULER_CRON_TOKEN;
    return Boolean(expectedToken && token && token === expectedToken);
}
async function isAuthorizedPoBillCronRequest(token) {
    const settings = await (0, repositories_1.getSettings)();
    const expectedToken = settings.poBillScheduler.cronToken || settings.scheduler.cronToken || env_1.env.SCHEDULER_CRON_TOKEN;
    return Boolean(expectedToken && token && token === expectedToken);
}
function writeWebhookTrace(event, context = {}) {
    try {
        fs_1.default.mkdirSync(paths_1.storageDirectoryPath, { recursive: true });
        fs_1.default.appendFileSync(webhookLogPath, JSON.stringify({
            timestamp: new Date().toISOString(),
            event,
            context: (0, helpers_1.sanitizeForLog)(context),
        }) + '\n', 'utf8');
    }
    catch (error) {
        console.warn('[webhook] Could not write webhook trace:', error instanceof Error ? error.message : error);
    }
}
function getWebhookToken(req) {
    const rawQueryToken = req.query.token;
    const queryToken = Array.isArray(rawQueryToken)
        ? String(rawQueryToken[0] || '').trim()
        : typeof rawQueryToken === 'string'
            ? rawQueryToken.trim()
            : '';
    if (queryToken) {
        return queryToken;
    }
    const authorization = String(req.get('authorization') || '').trim();
    const bearerMatch = authorization.match(/^Bearer\s+(.+)$/i);
    if (bearerMatch) {
        return bearerMatch[1].trim();
    }
    return String(req.get('x-odoo-webhook-token') ||
        req.get('x-webhook-token') ||
        '').trim();
}
function timingSafeTokenMatches(providedToken, expectedToken) {
    if (!providedToken || !expectedToken) {
        return false;
    }
    const provided = Buffer.from(providedToken);
    const expected = Buffer.from(expectedToken);
    return provided.length === expected.length && (0, node_crypto_1.timingSafeEqual)(provided, expected);
}
async function isAuthorizedWebhookOrCronRequest(token) {
    if (!token) {
        return false;
    }
    const configuredWebhookToken = env_1.env.ODOO_WEBHOOK_TOKEN?.trim();
    if (configuredWebhookToken && timingSafeTokenMatches(token, configuredWebhookToken)) {
        return true;
    }
    const settings = await (0, repositories_1.getSettings)();
    const cronToken = settings.scheduler?.cronToken?.trim() || env_1.env.SCHEDULER_CRON_TOKEN?.trim();
    if (cronToken && timingSafeTokenMatches(token, cronToken)) {
        return true;
    }
    const poCronToken = settings.poBillScheduler?.cronToken?.trim();
    if (poCronToken && timingSafeTokenMatches(token, poCronToken)) {
        return true;
    }
    return false;
}
function isCompanyExcluded(companyId, name) {
    if (companyId === 3 || companyId === '3')
        return true;
    if (Array.isArray(companyId) && (companyId[0] === 3 || companyId[0] === '3'))
        return true;
    if (companyId && typeof companyId === 'object' && !Array.isArray(companyId) && companyId.id === 3) {
        return true;
    }
    if (typeof name === 'string' && name.toUpperCase().startsWith('VA/'))
        return true;
    return false;
}
function parsePositiveInteger(value) {
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
        return value;
    }
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
        const parsed = Number(value);
        return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
    }
    return null;
}
function extractOdooWebhookPoId(payload, query = {}) {
    const rawModel = String(payload.model || payload._model || query.model || '')
        .toLowerCase()
        .trim();
    const rawType = String(payload.type || query.type || '')
        .toLowerCase()
        .trim();
    const isDirectPo = rawModel === 'purchase.order' || (!rawModel && rawType === 'po');
    if (isDirectPo) {
        return (parsePositiveInteger(payload.id) ||
            parsePositiveInteger(payload._id) ||
            parsePositiveInteger(payload.order_id) ||
            parsePositiveInteger(payload.po_id) ||
            parsePositiveInteger(query.id) ||
            parsePositiveInteger(query._id) ||
            parsePositiveInteger(query.order_id) ||
            parsePositiveInteger(query.po_id));
    }
    return (parsePositiveInteger(payload.purchase_id) ||
        parsePositiveInteger(payload.po_id) ||
        parsePositiveInteger(query.po_id));
}
function extractPrimaryRecordId(payload, query = {}) {
    return (parsePositiveInteger(payload.id) ||
        parsePositiveInteger(payload._id) ||
        parsePositiveInteger(payload.res_id) ||
        parsePositiveInteger(query.id) ||
        parsePositiveInteger(query._id));
}
function getStringField(raw, key) {
    const value = raw[key];
    return typeof value === 'string' ? value.trim() : '';
}
function isPdfMimeType(mimetype) {
    return mimetype.trim().toLowerCase() === 'application/pdf';
}
function filenameMatchesJobSummaryKeyword(filename, keyword) {
    const normalizedFilename = filename.trim().toLowerCase();
    const normalizedKeyword = keyword.trim().toLowerCase();
    return !normalizedKeyword || normalizedFilename.includes(normalizedKeyword);
}
function validateAttachmentUploadedPayload(body) {
    const errors = [];
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return {
            payload: null,
            errors: ['Request body must be a JSON object.'],
        };
    }
    const raw = body;
    const hasNativeAttachmentId = raw.id !== undefined;
    const attachmentId = parsePositiveInteger(raw.attachment_id) ||
        parsePositiveInteger(raw.id) ||
        parsePositiveInteger(raw._id);
    const orderId = parsePositiveInteger(raw.order_id) || parsePositiveInteger(raw.res_id);
    const filename = getStringField(raw, 'filename') || getStringField(raw, 'name');
    const resModel = getStringField(raw, 'res_model');
    const mimetype = getStringField(raw, 'mimetype');
    const sourceModel = getStringField(raw, '_model');
    const payloadFormat = hasNativeAttachmentId
        ? 'odoo_native'
        : 'custom';
    if (!attachmentId) {
        errors.push('attachment_id, id, or _id must be a positive integer.');
    }
    if (filename && filename.length > 512) {
        errors.push('filename or name must be 512 characters or fewer.');
    }
    if (raw.res_model !== undefined && raw.res_model !== null && typeof raw.res_model !== 'string') {
        errors.push('res_model must be a string when provided.');
    }
    else if (resModel.length > 128) {
        errors.push('res_model must be 128 characters or fewer.');
    }
    if (raw.mimetype !== undefined && raw.mimetype !== null && typeof raw.mimetype !== 'string') {
        errors.push('mimetype must be a string when provided.');
    }
    else if (mimetype.length > 128) {
        errors.push('mimetype must be 128 characters or fewer.');
    }
    if (raw._model !== undefined && raw._model !== null && typeof raw._model !== 'string') {
        errors.push('_model must be a string when provided.');
    }
    else if (sourceModel.length > 128) {
        errors.push('_model must be 128 characters or fewer.');
    }
    if (errors.length > 0 || !attachmentId) {
        return { payload: null, errors };
    }
    return {
        payload: {
            attachmentId,
            orderId: orderId || 0,
            filename: filename || '',
            resModel,
            mimetype,
            sourceModel,
            payloadFormat,
        },
        errors: [],
    };
}
router.post('/jobs/run-scheduler', async (_req, res) => {
    // Wait briefly until the scheduler_runs entry is inserted so it immediately
    // appears at the top of "Scheduler Run Summary" when /dashboard renders.
    await new Promise((resolve) => {
        const safetyTimer = setTimeout(resolve, 2500);
        void (0, schedulerService_1.runSchedulerCycle)('manual', {
            onRunCreated: () => {
                clearTimeout(safetyTimer);
                resolve();
            },
        }).catch(async (error) => {
            clearTimeout(safetyTimer);
            resolve();
            await (0, logService_1.logEvent)('error', 'Manual Sales Order scheduler background run failed', {
                error: error instanceof Error ? error.message : 'Unknown failure in manual Sales Order scheduler.',
            });
        });
    });
    res.redirect(`/dashboard?message=${encodeURIComponent('Sales Order scheduler run initiated in background.')}`);
});
router.post('/jobs/run-po-bill-scheduler', async (_req, res) => {
    // Wait briefly until the scheduler_runs entry is inserted so it immediately
    // appears at the top of "Scheduler Run Summary" when /dashboard renders.
    await new Promise((resolve) => {
        const safetyTimer = setTimeout(resolve, 2500);
        void (0, schedulerService_1.runPoBillSchedulerCycle)('manual', {
            onRunCreated: () => {
                clearTimeout(safetyTimer);
                resolve();
            },
        }).catch(async (error) => {
            clearTimeout(safetyTimer);
            resolve();
            await (0, logService_1.logEvent)('error', 'Manual PO bill scheduler background run failed', {
                error: error instanceof Error ? error.message : 'Unknown failure in manual PO bill scheduler.',
            });
        });
    });
    res.redirect(`/dashboard?message=${encodeURIComponent('PO bill scheduler run initiated in background.')}`);
});
router.get('/jobs/send-shop-floor-task-reminders', async (req, res) => {
    if (!(await isAuthorizedCronRequest(getWebhookToken(req)))) {
        return res.status(403).json({ ok: false, message: 'Invalid scheduler token.' });
    }
    void (0, odooClient_1.runWithOdooPriority)('background', () => (0, emailAutomationService_1.runEmailAutomations)()).catch(() => undefined);
    try {
        const result = await (0, shopFloorTaskReminderService_1.sendHourlyShopFloorTaskReminders)();
        return res.json({ ok: true, ...result });
    }
    catch (error) {
        return res.status(500).json({ ok: false, message: error instanceof Error ? error.message : 'Could not send reminders.' });
    }
});
router.get('/jobs/run-email-automations', async (req, res) => {
    if (!(await isAuthorizedCronRequest(getWebhookToken(req)))) {
        return res.status(403).json({ ok: false, message: 'Invalid scheduler token.' });
    }
    try {
        await (0, odooClient_1.runWithOdooPriority)('background', () => (0, emailAutomationService_1.runEmailAutomations)());
        return res.json({ ok: true, message: 'Email automations check completed.' });
    }
    catch (error) {
        return res.status(500).json({ ok: false, message: error instanceof Error ? error.message : 'Could not run email automations.' });
    }
});
router.post('/jobs/attachment-uploaded', async (req, res) => {
    const configuredToken = env_1.env.ODOO_WEBHOOK_TOKEN.trim();
    const providedToken = getWebhookToken(req);
    const requestContext = {
        ipAddress: req.ip || req.socket.remoteAddress || '',
        userAgent: req.get('user-agent') || '',
        contentType: req.get('content-type') || '',
        contentLength: req.get('content-length') || '',
    };
    writeWebhookTrace('received', {
        ...requestContext,
        hasConfiguredToken: Boolean(configuredToken),
        hasProvidedToken: Boolean(providedToken),
        queryKeys: Object.keys(req.query || {}),
        body: req.body,
    });
    if (!configuredToken) {
        writeWebhookTrace('rejected_not_configured', requestContext);
        await (0, logService_1.logEvent)('error', 'Odoo attachment webhook rejected because token is not configured', {
            ...requestContext,
        });
        return res.status(503).json({
            ok: false,
            status: 'not_configured',
            error: 'ODOO_WEBHOOK_TOKEN is not configured.',
        });
    }
    if (!timingSafeTokenMatches(providedToken, configuredToken)) {
        writeWebhookTrace('rejected_invalid_token', {
            ...requestContext,
            hasProvidedToken: Boolean(providedToken),
        });
        await (0, logService_1.logEvent)('warn', 'Odoo attachment webhook rejected invalid token', {
            ...requestContext,
        });
        return res.status(401).json({
            ok: false,
            status: 'unauthorized',
            error: 'Invalid webhook token.',
        });
    }
    const validation = validateAttachmentUploadedPayload(req.body);
    if (!validation.payload) {
        writeWebhookTrace('rejected_validation_error', {
            ...requestContext,
            errors: validation.errors,
            body: req.body,
        });
        await (0, logService_1.logEvent)('warn', 'Odoo attachment webhook validation failed', {
            ...requestContext,
            errors: validation.errors,
            payload: req.body,
        });
        return res.status(400).json({
            ok: false,
            status: 'validation_error',
            errors: validation.errors,
        });
    }
    const payload = validation.payload;
    writeWebhookTrace('payload_validated', {
        ...requestContext,
        payload,
    });
    if (payload.sourceModel && payload.sourceModel !== 'ir.attachment') {
        writeWebhookTrace('ignored_source_model', {
            ...requestContext,
            payload,
            reason: '_model is not ir.attachment.',
        });
        await (0, logService_1.logEvent)('info', 'Odoo attachment webhook ignored non-attachment source model', {
            ...requestContext,
            payloadFormat: payload.payloadFormat,
            attachmentId: payload.attachmentId,
            orderId: payload.orderId,
            filename: payload.filename,
            sourceModel: payload.sourceModel,
            resModel: payload.resModel,
        });
        return res.json({
            ok: true,
            status: 'ignored',
            reason: '_model is not ir.attachment.',
            attachmentId: payload.attachmentId,
            orderId: payload.orderId,
        });
    }
    if (payload.resModel && !['sale.order', 'mail.message'].includes(payload.resModel)) {
        writeWebhookTrace('ignored_linked_model', {
            ...requestContext,
            payload,
            reason: 'res_model is not sale.order or mail.message.',
        });
        await (0, logService_1.logEvent)('info', 'Odoo attachment webhook ignored unsupported linked model', {
            ...requestContext,
            payloadFormat: payload.payloadFormat,
            attachmentId: payload.attachmentId,
            orderId: payload.orderId,
            filename: payload.filename,
            resModel: payload.resModel,
        });
        return res.json({
            ok: true,
            status: 'ignored',
            reason: 'res_model is not sale.order or mail.message.',
            attachmentId: payload.attachmentId,
            orderId: payload.orderId,
        });
    }
    if (payload.mimetype && !isPdfMimeType(payload.mimetype)) {
        writeWebhookTrace('ignored_non_pdf', {
            ...requestContext,
            payload,
            reason: 'mimetype is not application/pdf.',
        });
        await (0, logService_1.logEvent)('info', 'Odoo attachment webhook ignored non-PDF payload', {
            ...requestContext,
            payloadFormat: payload.payloadFormat,
            attachmentId: payload.attachmentId,
            orderId: payload.orderId,
            filename: payload.filename,
            resModel: payload.resModel,
            mimetype: payload.mimetype,
        });
        return res.json({
            ok: true,
            status: 'ignored',
            reason: 'mimetype is not application/pdf.',
            attachmentId: payload.attachmentId,
            orderId: payload.orderId,
            filename: payload.filename,
        });
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        if (!payload.orderId || !payload.filename) {
            try {
                const attachmentRecord = await client.getAttachmentRecord(payload.attachmentId);
                if (attachmentRecord) {
                    payload.orderId = attachmentRecord.res_id || payload.orderId;
                    payload.filename = attachmentRecord.name || payload.filename;
                    payload.resModel = attachmentRecord.res_model || payload.resModel;
                    payload.mimetype = attachmentRecord.mimetype || payload.mimetype;
                }
            }
            catch (err) {
                console.warn('[webhook] Could not auto-enrich attachment details from Odoo:', err);
            }
        }
        if (payload.filename && !filenameMatchesJobSummaryKeyword(payload.filename, settings.parser.filenameKeyword)) {
            writeWebhookTrace('ignored_filename_keyword', {
                ...requestContext,
                payload,
                filenameKeyword: settings.parser.filenameKeyword,
            });
            await (0, logService_1.logEvent)('info', 'Odoo attachment webhook ignored filename that does not match Job Summary rules', {
                ...requestContext,
                payloadFormat: payload.payloadFormat,
                attachmentId: payload.attachmentId,
                orderId: payload.orderId,
                filename: payload.filename,
                resModel: payload.resModel,
                mimetype: payload.mimetype || null,
                filenameKeyword: settings.parser.filenameKeyword,
            });
            return res.json({
                ok: true,
                status: 'ignored',
                reason: 'filename does not match the configured Job Summary PDF rules.',
                attachmentId: payload.attachmentId,
                orderId: payload.orderId,
                filename: payload.filename,
            });
        }
        let targetOrderId = payload.orderId;
        if (payload.resModel === 'mail.message') {
            const messageTarget = await client.getMailMessageTarget(payload.orderId);
            if (!messageTarget) {
                writeWebhookTrace('failed_mail_message_unresolved', {
                    ...requestContext,
                    payload,
                });
                await (0, logService_1.logEvent)('warn', 'Odoo attachment webhook could not resolve chatter message target', {
                    ...requestContext,
                    payloadFormat: payload.payloadFormat,
                    attachmentId: payload.attachmentId,
                    messageId: payload.orderId,
                    filename: payload.filename,
                });
                return res.status(422).json({
                    ok: false,
                    status: 'validation_error',
                    errors: ['The mail.message record could not be resolved to a Sales Order.'],
                });
            }
            if (messageTarget.model !== 'sale.order') {
                writeWebhookTrace('ignored_mail_message_target', {
                    ...requestContext,
                    payload,
                    messageTarget,
                });
                await (0, logService_1.logEvent)('info', 'Odoo attachment webhook ignored chatter message for non-Sales Order record', {
                    ...requestContext,
                    payloadFormat: payload.payloadFormat,
                    attachmentId: payload.attachmentId,
                    messageId: payload.orderId,
                    filename: payload.filename,
                    messageModel: messageTarget.model,
                    messageResId: messageTarget.res_id,
                    recordName: messageTarget.record_name || null,
                });
                return res.json({
                    ok: true,
                    status: 'ignored',
                    reason: 'mail.message target is not sale.order.',
                    attachmentId: payload.attachmentId,
                    orderId: messageTarget.res_id,
                    filename: payload.filename,
                });
            }
            targetOrderId = messageTarget.res_id;
            writeWebhookTrace('resolved_mail_message_to_sale_order', {
                ...requestContext,
                payload,
                messageTarget,
                targetOrderId,
            });
            await (0, logService_1.logEvent)('info', 'Odoo attachment webhook resolved chatter attachment to Sales Order', {
                ...requestContext,
                payloadFormat: payload.payloadFormat,
                attachmentId: payload.attachmentId,
                messageId: payload.orderId,
                orderId: targetOrderId,
                filename: payload.filename,
                recordName: messageTarget.record_name || null,
            });
        }
        const attachments = await client.getAttachments(targetOrderId);
        const attachment = attachments.find((item) => item.id === payload.attachmentId);
        if (!attachment) {
            writeWebhookTrace('failed_attachment_not_on_order', {
                ...requestContext,
                payload,
                targetOrderId,
                visibleAttachmentIds: attachments.map((item) => item.id),
            });
            await (0, logService_1.logEvent)('warn', 'Odoo attachment webhook referenced an attachment outside the Sales Order', {
                ...requestContext,
                payloadFormat: payload.payloadFormat,
                attachmentId: payload.attachmentId,
                orderId: targetOrderId,
                payloadResId: payload.orderId,
                filename: payload.filename,
            });
            return res.status(422).json({
                ok: false,
                status: 'validation_error',
                errors: ['The attachment was not found on the provided Sales Order.'],
            });
        }
        if (!(0, helpers_1.isJobSummaryAttachment)(attachment, settings.parser.filenameKeyword)) {
            writeWebhookTrace('ignored_attachment_not_matching', {
                ...requestContext,
                payload,
                targetOrderId,
                attachment,
                filenameKeyword: settings.parser.filenameKeyword,
            });
            await (0, logService_1.logEvent)('info', 'Odoo attachment webhook ignored non-matching attachment', {
                ...requestContext,
                payloadFormat: payload.payloadFormat,
                attachmentId: payload.attachmentId,
                orderId: targetOrderId,
                payloadResId: payload.orderId,
                providedFilename: payload.filename,
                actualFilename: attachment.name,
                providedMimetype: payload.mimetype || null,
                mimetype: attachment.mimetype || null,
                filenameKeyword: settings.parser.filenameKeyword,
            });
            return res.json({
                ok: true,
                status: 'ignored',
                reason: 'Attachment is not a matching Job Summary PDF.',
                attachmentId: payload.attachmentId,
                orderId: targetOrderId,
                filename: attachment.name,
            });
        }
        if (payload.filename !== attachment.name) {
            await (0, logService_1.logEvent)('warn', 'Odoo attachment webhook filename differed from Odoo attachment record', {
                ...requestContext,
                payloadFormat: payload.payloadFormat,
                attachmentId: payload.attachmentId,
                orderId: targetOrderId,
                payloadResId: payload.orderId,
                providedFilename: payload.filename,
                actualFilename: attachment.name,
                providedMimetype: payload.mimetype || null,
                actualMimetype: attachment.mimetype || null,
            });
        }
        await (0, logService_1.logEvent)('info', 'Odoo attachment webhook accepted Job Summary attachment', {
            ...requestContext,
            payloadFormat: payload.payloadFormat,
            attachmentId: payload.attachmentId,
            orderId: targetOrderId,
            payloadResId: payload.orderId,
            filename: attachment.name,
            providedMimetype: payload.mimetype || null,
            actualMimetype: attachment.mimetype || null,
        });
        const history = await (0, extractionService_1.extractAttachmentForOrder)(targetOrderId, payload.attachmentId);
        const sendResult = await (0, extractionService_1.sendExtractedResultToOdoo)(history.id, false);
        let reminderCloseResult = null;
        try {
            reminderCloseResult = await (0, jobSummaryReminderService_1.closeOpenJobSummaryReminderActivities)(client, targetOrderId, `Job Summary PDF ${attachment.name} was uploaded.`);
        }
        catch (reminderError) {
            const reminderMessage = reminderError instanceof Error ? reminderError.message : 'Unknown reminder close error.';
            reminderCloseResult = {
                status: 'failed',
                reason: reminderMessage,
            };
            await (0, logService_1.logEvent)('warn', 'Odoo attachment webhook could not close missing Job Summary activity', {
                ...requestContext,
                payloadFormat: payload.payloadFormat,
                attachmentId: payload.attachmentId,
                orderId: targetOrderId,
                filename: attachment.name,
                error: reminderMessage,
            });
        }
        // Immediately audit any linked confirmed Purchase Orders against the newly uploaded Job Summary FIRST
        try {
            const latestExtracted = await (0, repositories_1.getLatestExtractedResultByOrderId)(targetOrderId);
            if (latestExtracted?.resultJson) {
                await (0, odooClient_1.runWithOdooPriority)('high', () => (0, poJobSummaryAuditService_1.auditLinkedPurchaseOrdersForSaleOrder)(client, targetOrderId, latestExtracted.resultJson));
            }
        }
        catch (auditError) {
            await (0, logService_1.logEvent)('warn', 'Odoo attachment webhook failed to audit linked Purchase Orders', {
                orderId: targetOrderId,
                error: auditError instanceof Error ? auditError.message : String(auditError),
            });
        }
        // Fire MO component/stock reconciliation asynchronously right AFTER PO audit finishes so
        // MO components update within seconds with 0ms added to PO matching or webhook latency.
        void (0, stockProcessingService_1.processSaleOrderStock)(targetOrderId, { skipMultiSummaryRefetch: true }).catch((stockErr) => {
            void (0, logService_1.logEvent)('warn', 'Odoo attachment webhook background MO stock reconciliation failed', {
                orderId: targetOrderId,
                error: stockErr instanceof Error ? stockErr.message : String(stockErr),
            }).catch(() => undefined);
        });
        writeWebhookTrace('processed', {
            ...requestContext,
            payload,
            targetOrderId,
            attachment,
            historyId: history.id,
            sendSkipped: sendResult.skipped,
            resultStatus: sendResult.history.status,
            summary: sendResult.history.summary,
            reminderCloseResult,
        });
        await (0, logService_1.logEvent)('info', 'Odoo attachment webhook processed Job Summary attachment', {
            ...requestContext,
            payloadFormat: payload.payloadFormat,
            attachmentId: payload.attachmentId,
            orderId: targetOrderId,
            payloadResId: payload.orderId,
            filename: attachment.name,
            historyId: history.id,
            sendSkipped: sendResult.skipped,
            historyStatus: sendResult.history.status,
            summary: sendResult.history.summary,
            reminderCloseResult,
        }, history.id);
        return res.json({
            ok: true,
            status: 'processed',
            attachmentId: payload.attachmentId,
            orderId: targetOrderId,
            filename: attachment.name,
            historyId: history.id,
            sendSkipped: sendResult.skipped,
            resultStatus: sendResult.history.status,
            summary: sendResult.history.summary,
            reminderCloseResult,
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : 'Attachment webhook failed.';
        writeWebhookTrace('failed_internal_error', {
            ...requestContext,
            payload,
            error: message,
        });
        await (0, logService_1.logEvent)('error', 'Odoo attachment webhook failed', {
            ...requestContext,
            payloadFormat: payload.payloadFormat,
            attachmentId: payload.attachmentId,
            orderId: payload.orderId,
            filename: payload.filename,
            error: message,
        });
        return res.status(500).json({
            ok: false,
            status: 'error',
            error: message,
        });
    }
});
router.get('/jobs/attachment-uploaded/test', async (req, res) => {
    const configuredToken = env_1.env.ODOO_WEBHOOK_TOKEN.trim();
    const providedToken = getWebhookToken(req);
    const authorized = timingSafeTokenMatches(providedToken, configuredToken);
    writeWebhookTrace('test_endpoint_hit', {
        ipAddress: req.ip || req.socket.remoteAddress || '',
        userAgent: req.get('user-agent') || '',
        hasConfiguredToken: Boolean(configuredToken),
        hasProvidedToken: Boolean(providedToken),
        authorized,
    });
    if (!configuredToken) {
        return res.status(503).json({
            ok: false,
            status: 'not_configured',
            error: 'ODOO_WEBHOOK_TOKEN is not configured.',
        });
    }
    if (!authorized) {
        return res.status(401).json({
            ok: false,
            status: 'unauthorized',
            error: 'Invalid webhook token.',
        });
    }
    return res.json({
        ok: true,
        status: 'ready',
        message: 'Webhook endpoint is reachable and the token is valid.',
    });
});
router.get('/jobs/run-scheduler', async (req, res) => {
    const token = String(req.query.token || '');
    if (!(await isAuthorizedCronRequest(token))) {
        return res.status(403).json({ ok: false, error: 'Invalid scheduler token.' });
    }
    // Piggyback due email automations (including Wednesday Shop Floor Report catch-up) on external cron pings
    // so LiteSpeed/Passenger idle sleep never prevents scheduled emails from firing.
    void (0, odooClient_1.runWithOdooPriority)('background', () => (0, emailAutomationService_1.runEmailAutomations)()).catch(() => undefined);
    let mpesaNotification = null;
    try {
        try {
            mpesaNotification = await (0, mpesaReviewNotificationService_1.sendDailyMpesaReviewNotification)();
        }
        catch (notificationError) {
            mpesaNotification = {
                sent: false,
                reason: notificationError instanceof Error ? notificationError.message : 'notification_failed',
                statementCount: 0,
            };
        }
        const syncMode = req.query.sync === '1' || req.query.sync === 'true';
        if (syncMode) {
            const result = await (0, schedulerService_1.runSchedulerCycle)('cron');
            return res.json({
                ok: true,
                runId: result.run.id,
                status: result.run.status,
                summary: result.run.summary,
                scannedCount: result.scannedCount,
                processedCount: result.processedCount,
                skippedCount: result.skippedCount,
                failedCount: result.failedCount,
                throttled: Boolean(result.throttled),
                throttleMinutes: result.throttleMinutes || null,
                mpesaNotification,
            });
        }
        void (0, schedulerService_1.runSchedulerCycle)('cron').catch(async (error) => {
            await (0, logService_1.logEvent)('error', 'Cron Sales Order scheduler background run failed', {
                error: error instanceof Error ? error.message : 'Unknown failure in background Sales Order scheduler.',
            });
        });
        return res.json({
            ok: true,
            status: 'initiated',
            message: 'Sales Order scheduler run initiated in background.',
            mpesaNotification,
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : 'Scheduler failed.';
        res.status(500).json({ ok: false, error: message, mpesaNotification });
    }
});
router.get('/jobs/run-po-bill-scheduler', async (req, res) => {
    const token = String(req.query.token || '');
    if (!(await isAuthorizedPoBillCronRequest(token))) {
        return res.status(403).json({ ok: false, error: 'Invalid scheduler token.' });
    }
    // Piggyback due email automations (including Wednesday Shop Floor Report catch-up) on external cron pings.
    void (0, odooClient_1.runWithOdooPriority)('background', () => (0, emailAutomationService_1.runEmailAutomations)()).catch(() => undefined);
    let mpesaNotification = null;
    try {
        try {
            mpesaNotification = await (0, mpesaReviewNotificationService_1.sendDailyMpesaReviewNotification)();
        }
        catch (notificationError) {
            mpesaNotification = {
                sent: false,
                reason: notificationError instanceof Error ? notificationError.message : 'notification_failed',
                statementCount: 0,
            };
        }
        const asyncMode = req.query.async === '1' || req.query.async === 'true';
        if (!asyncMode) {
            const result = await (0, schedulerService_1.runPoBillSchedulerCycle)('cron');
            return res.json({
                ok: true,
                runId: result.run.id,
                status: result.run.status,
                summary: result.run.summary,
                scannedCount: result.scannedCount,
                processedCount: result.processedCount,
                skippedCount: result.skippedCount,
                failedCount: result.failedCount,
                throttled: Boolean(result.throttled),
                throttleMinutes: result.throttleMinutes || null,
                mpesaNotification,
            });
        }
        void (0, schedulerService_1.runPoBillSchedulerCycle)('cron').catch(async (error) => {
            await (0, logService_1.logEvent)('error', 'Cron PO bill scheduler background run failed', {
                error: error instanceof Error ? error.message : 'Unknown failure in background PO bill scheduler.',
            });
        });
        return res.json({
            ok: true,
            status: 'initiated',
            message: 'PO bill scheduler run initiated in background.',
            mpesaNotification,
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : 'PO bill scheduler failed.';
        res.status(500).json({ ok: false, error: message, mpesaNotification });
    }
});
router.get('/jobs/send-mpesa-review-notification', async (req, res) => {
    const token = String(req.query.token || '');
    if (!(await isAuthorizedCronRequest(token))) {
        return res.status(403).json({ ok: false, error: 'Invalid scheduler token.' });
    }
    // Piggyback due email automations (including Wednesday Shop Floor Report catch-up) on external cron pings
    // so LiteSpeed/Passenger idle sleep never prevents scheduled emails from firing.
    void (0, odooClient_1.runWithOdooPriority)('background', () => (0, emailAutomationService_1.runEmailAutomations)()).catch(() => undefined);
    try {
        const mpesaNotification = await (0, mpesaReviewNotificationService_1.sendDailyMpesaReviewNotification)();
        res.json({ ok: true, mpesaNotification });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : 'M-Pesa notification failed.';
        res.status(500).json({ ok: false, error: message });
    }
});
router.get('/jobs/scheduler-failures/export.csv', async (req, res) => {
    try {
        const range = req.query.range || 'weekly';
        const fromDate = req.query.fromDate;
        const toDate = req.query.toDate;
        const report = await (0, schedulerFailureAnalysisService_1.getSchedulerFailureReport)({ range, fromDate, toDate });
        const csv = (0, schedulerFailureAnalysisService_1.generateSchedulerFailureCsv)(report);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="scheduler-failures-${fromDate || range}-${new Date().toISOString().slice(0, 10)}.csv"`);
        return res.send(csv);
    }
    catch (error) {
        return res.status(500).send('Could not generate CSV failure report.');
    }
});
router.get('/jobs/scheduler-failures/report.pdf', async (req, res) => {
    try {
        const range = req.query.range || 'weekly';
        const fromDate = req.query.fromDate;
        const toDate = req.query.toDate;
        const report = await (0, schedulerFailureAnalysisService_1.getSchedulerFailureReport)({ range, fromDate, toDate });
        const pdfBuffer = await (0, schedulerFailureAnalysisService_1.renderSchedulerFailurePdf)(report);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="scheduler-failures-${fromDate || range}-${new Date().toISOString().slice(0, 10)}.pdf"`);
        return res.send(pdfBuffer);
    }
    catch (error) {
        return res.status(500).send('Could not generate PDF failure report.');
    }
});
router.get('/jobs/scheduler-failures/json', async (req, res) => {
    try {
        const range = req.query.range || 'weekly';
        const fromDate = req.query.fromDate;
        const toDate = req.query.toDate;
        const report = await (0, schedulerFailureAnalysisService_1.getSchedulerFailureReport)({ range, fromDate, toDate });
        return res.json({ ok: true, report });
    }
    catch (error) {
        return res.status(500).json({ ok: false, message: 'Could not fetch failure report.' });
    }
});
async function handleOdooSyncWebhook(req, res) {
    const bodyToken = req.body && typeof req.body === 'object' && typeof req.body.token === 'string'
        ? String(req.body.token).trim()
        : '';
    const token = getWebhookToken(req) || bodyToken;
    if (!(await isAuthorizedWebhookOrCronRequest(token))) {
        writeWebhookTrace('sync_rejected_invalid_token', {
            ip: req.ip || req.socket.remoteAddress,
            path: req.originalUrl || req.path,
            hasToken: Boolean(token),
        });
        return res.status(401).json({
            ok: false,
            error: 'Invalid or missing authentication token. Provide ?token=..., Bearer header, or X-Odoo-Webhook-Token.',
        });
    }
    const payload = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? req.body
        : {};
    const companyId = payload.company_id ?? req.query.company_id;
    const recordName = payload.name ?? req.query.name;
    if (isCompanyExcluded(companyId, recordName)) {
        writeWebhookTrace('sync_skipped_excluded_company', {
            companyId,
            recordName,
        });
        return res.json({
            ok: true,
            status: 'ignored',
            message: 'Event is for excluded company (URBAN VIBE 2 / VA prefix). Sync ignored.',
        });
    }
    const rawModel = String(payload.model || payload._model || req.query.model || '')
        .toLowerCase()
        .trim();
    const rawType = String(payload.type || req.query.type || '')
        .toLowerCase()
        .trim();
    let resolvedType = 'all';
    if (rawModel === 'mrp.production' ||
        rawModel === 'mrp.workorder' ||
        ['mo', 'mrp', 'workorder', 'board', 'boards'].includes(rawType)) {
        resolvedType = 'mo';
    }
    else if (rawModel === 'stock.picking' ||
        ['receipt', 'receipts', 'delivery', 'deliveries', 'picking', 'pickings'].includes(rawType)) {
        resolvedType = 'picking';
    }
    else if (rawModel === 'stock.quant' || ['stock', 'quant', 'inventory'].includes(rawType)) {
        resolvedType = 'stock';
    }
    else if (rawModel === 'hr.attendance' ||
        ['attendance', 'checkin', 'checkout', 'check-in', 'check-out'].includes(rawType)) {
        resolvedType = 'attendance';
    }
    else if (rawModel === 'purchase.order' ||
        rawModel === 'account.move' ||
        rawModel === 'account.payment' ||
        ['po', 'purchase', 'purchases', 'procurement', 'bill', 'bills', 'invoice', 'invoices', 'payment', 'payments'].includes(rawType)) {
        resolvedType = 'po';
    }
    else if (rawModel === 'sale.order' ||
        rawModel === 'ir.attachment' ||
        ['so', 'sale', 'sales', 'job_summary', 'jobsummary', 'scheduler'].includes(rawType)) {
        resolvedType = 'so';
    }
    writeWebhookTrace('sync_received', {
        syncType: resolvedType,
        rawModel,
        rawType,
        recordId: payload.id ?? payload._id ?? payload.res_id ?? req.query.id ?? null,
    });
    // Respond immediately (<20ms) so Odoo Automated Action / Webhook caller never times out
    res.json({
        ok: true,
        status: 'queued',
        syncType: resolvedType,
        message: `Background ${resolvedType} sync queued successfully.`,
    });
    // Execute background cache invalidation and targeted sync
    void (async () => {
        try {
            const queryRecord = (req.query || {});
            if (resolvedType === 'mo') {
                const rawWoId = parsePositiveInteger(payload.id) ||
                    parsePositiveInteger(payload._id) ||
                    parsePositiveInteger(req.query.id);
                const targetState = String(payload.state || req.query.state || '').toLowerCase().trim();
                let moId = null;
                if (rawModel === 'mrp.workorder') {
                    moId =
                        parsePositiveInteger(payload.production_id) ||
                            (Array.isArray(payload.production_id) ? parsePositiveInteger(payload.production_id[0]) : null) ||
                            parsePositiveInteger(req.query.production_id) ||
                            parsePositiveInteger(req.query.mo_id);
                }
                else {
                    moId =
                        parsePositiveInteger(payload.id) ||
                            parsePositiveInteger(payload._id) ||
                            parsePositiveInteger(payload.mo_id) ||
                            parsePositiveInteger(payload.production_id) ||
                            parsePositiveInteger(req.query.id);
                }
                // 1. Fast-path optimistic update if state is known (e.g. work order started or closed)
                if (targetState && (moId || (rawModel === 'mrp.production' && rawWoId))) {
                    const effectiveMoId = (rawModel === 'mrp.production' && rawWoId) ? rawWoId : moId;
                    const mappedState = targetState === 'progress'
                        ? 'progress'
                        : targetState === 'done' || targetState === 'to_close'
                            ? 'done'
                            : targetState === 'paused'
                                ? 'paused'
                                : 'confirmed';
                    await (0, shopFloor_1.optimisticallyUpdateSharedWorkOrderState)(effectiveMoId, mappedState);
                }
                // 2. Clear stale cache, sync pending MO processes, and trigger full live work order refresh from Odoo
                await (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(true);
                await (0, shopFloor_1.refreshSharedWorkOrders)();
                if (moId) {
                    try {
                        const settings = await (0, repositories_1.getSettings)();
                        const client = new odooClient_1.OdooClient(settings.odoo);
                        await (0, workOrderQuantityReconciliationService_1.reconcileWorkOrderQuantitiesForMo)(client, moId);
                    }
                    catch {
                        // Non-critical background sync
                    }
                }
            }
            else if (resolvedType === 'picking') {
                shopFloor_1.shopFloorCache.clearPrefix('shop-floor-dashboard:');
                shopFloor_1.shopFloorCache.clearPrefix('shop-floor:receipts:');
                shopFloor_1.shopFloorCache.clearPrefix('shop-floor:deliveries:');
                const pickingId = parsePositiveInteger(payload.id) ||
                    parsePositiveInteger(payload._id) ||
                    parsePositiveInteger(payload.picking_id) ||
                    parsePositiveInteger(req.query.id);
                await Promise.allSettled([
                    (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:receipts:'),
                    (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:deliveries:'),
                    (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:shared-board-reg:'),
                    (0, stockMirrorService_1.refreshStockMirror)(),
                    (0, shopFloor_1.refreshSharedWorkOrders)(),
                    (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(true),
                    pickingId
                        ? (async () => {
                            const settings = await (0, repositories_1.getSettings)();
                            const client = new odooClient_1.OdooClient(settings.odoo);
                            await (0, saleOrderInvoicePaymentReminderService_1.checkSaleOrderInvoicePaymentForPicking)(client, pickingId);
                        })()
                        : Promise.resolve(),
                ]);
            }
            else if (resolvedType === 'stock') {
                shopFloor_1.shopFloorCache.clearPrefix('shop-floor-dashboard:');
                await Promise.allSettled([
                    (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:shared-board-reg:'),
                    (0, stockMirrorService_1.refreshStockMirror)(),
                    (0, shopFloor_1.refreshSharedWorkOrders)(),
                    (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(true),
                ]);
            }
            else if (resolvedType === 'attendance' || rawModel === 'hr.attendance') {
                shopFloor_1.shopFloorCache.clearPrefix('shop-floor-dashboard:');
                shopFloor_1.shopFloorCache.delete('shop-floor:operators-list:v1');
                shopFloor_1.shopFloorCache.delete('shop-floor:operators-list:v2');
                await Promise.allSettled([
                    (0, repositories_1.deleteShopFloorDashboardSnapshot)(),
                    (0, repositories_1.deleteShopFloorSharedCache)('shop-floor:operators-list:v1'),
                    (0, repositories_1.deleteShopFloorSharedCache)('shop-floor:operators-list:v2'),
                ]);
                await (0, logService_1.logEvent)('info', 'Odoo attendance sync webhook processed', {
                    recordId: payload.id ?? payload._id ?? req.query.id ?? null,
                    employeeId: payload.employee_id ?? req.query.employee_id ?? null,
                });
            }
            else if (resolvedType === 'po') {
                const poId = extractOdooWebhookPoId(payload, queryRecord);
                const settings = await (0, repositories_1.getSettings)();
                const client = new odooClient_1.OdooClient(settings.odoo);
                const rawRecordId = extractPrimaryRecordId(payload, queryRecord);
                if (poId) {
                    // Run PO vs Job Summary audit at high Odoo queue priority so PO confirmation checks
                    // execute in real time (~1-2s) even if background schedulers are busy.
                    await Promise.allSettled([
                        (0, odooClient_1.runWithOdooPriority)('high', () => (0, poJobSummaryAuditService_1.auditPurchaseOrderAgainstJobSummary)(client, poId, undefined, { triggerSource: 'po_webhook' })),
                        (0, crossCompanySyncService_1.syncStandaloneEtrPoToCompany3)(client, poId),
                        (0, saleOrderInvoicePaymentReminderService_1.checkSaleOrderInvoicePaymentForPurchaseOrder)(client, poId),
                    ]);
                    void (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(true).catch(() => null);
                }
                else if (rawModel === 'account.move' && rawRecordId) {
                    await Promise.allSettled([
                        (0, saleOrderInvoicePaymentReminderService_1.checkSaleOrderInvoicePaymentForInvoice)(client, rawRecordId),
                    ]);
                }
                else if (rawModel === 'account.payment' && rawRecordId) {
                    await Promise.allSettled([
                        (0, saleOrderInvoicePaymentReminderService_1.checkSaleOrderInvoicePaymentForPayment)(client, rawRecordId),
                    ]);
                }
                else {
                    await Promise.allSettled([
                        (0, schedulerService_1.runPoBillSchedulerCycle)('cron'),
                        (0, crossCompanySyncService_1.syncAllPendingStandaloneEtrPos)(client),
                    ]);
                    void (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(true).catch(() => null);
                }
            }
            else if (resolvedType === 'so') {
                const attachmentId = parsePositiveInteger(payload.attachment_id) ||
                    parsePositiveInteger(req.query.attachment_id) ||
                    (rawModel === 'ir.attachment'
                        ? parsePositiveInteger(payload.id) || parsePositiveInteger(payload._id) || parsePositiveInteger(req.query.id)
                        : null);
                const orderId = parsePositiveInteger(payload.order_id) ||
                    parsePositiveInteger(payload.res_id) ||
                    parsePositiveInteger(req.query.order_id) ||
                    parsePositiveInteger(req.query.res_id) ||
                    (rawModel === 'sale.order' || (!rawModel && rawType === 'so')
                        ? parsePositiveInteger(payload.id) || parsePositiveInteger(payload._id) || parsePositiveInteger(req.query.id)
                        : null);
                if (orderId) {
                    // Run the complete single-order Job Summary pipeline immediately (extract -> send to Odoo &
                    // adjust cutting WO quantities -> modify MO components/stock -> audit PO vs Job Summary -> close reminders)
                    // without waiting for the 15-minute scheduler cooldown or PO Bill lock.
                    await (0, odooClient_1.runWithOdooPriority)('high', () => (0, jobSummaryFastWatcherService_1.processSingleSaleOrderJobSummaryNow)(orderId, attachmentId || undefined, {
                        triggerSource: 'webhook',
                    }));
                    try {
                        const settings = await (0, repositories_1.getSettings)();
                        const client = new odooClient_1.OdooClient(settings.odoo);
                        await (0, saleOrderInvoicePaymentReminderService_1.checkSaleOrderInvoiceAndPayment)(client, orderId).catch(() => null);
                    }
                    catch {
                        // Non-critical billing check
                    }
                }
                else {
                    // Full Sales Order scheduler cycle run
                    await (0, schedulerService_1.runSchedulerCycle)('cron');
                }
            }
            else {
                shopFloor_1.shopFloorCache.clearPrefix('shop-floor-dashboard:');
                shopFloor_1.shopFloorCache.clearPrefix('shop-floor:receipts:');
                shopFloor_1.shopFloorCache.clearPrefix('shop-floor:deliveries:');
                await Promise.allSettled([
                    (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:receipts:'),
                    (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:deliveries:'),
                    (0, repositories_1.deleteShopFloorDashboardSnapshot)(),
                    (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(true),
                    (0, stockMirrorService_1.refreshStockMirror)(),
                    (0, schedulerService_1.runSchedulerCycle)('cron'),
                ]);
            }
            await (0, logService_1.logEvent)('info', 'Odoo sync webhook triggered background sync completed', {
                syncType: resolvedType,
                model: rawModel || null,
                recordId: payload.id ?? payload._id ?? payload.res_id ?? req.query.id ?? null,
            });
        }
        catch (bgError) {
            await (0, logService_1.logEvent)('error', 'Odoo sync webhook background sync execution failed', {
                syncType: resolvedType,
                error: bgError instanceof Error ? bgError.message : String(bgError),
            });
        }
    })();
}
router.post('/jobs/odoo-sync', handleOdooSyncWebhook);
router.get('/jobs/odoo-sync', handleOdooSyncWebhook);
router.post('/api/webhooks/odoo-sync', handleOdooSyncWebhook);
router.get('/api/webhooks/odoo-sync', handleOdooSyncWebhook);
router.all('/jobs/mo-stock-shortage', async (req, res) => {
    const token = getWebhookToken(req);
    const authorized = (await isAuthorizedCronRequest(token)) || (await isAuthorizedPoBillCronRequest(token)) || (Boolean(env_1.env.ODOO_WEBHOOK_TOKEN) && token === env_1.env.ODOO_WEBHOOK_TOKEN);
    if (!authorized && req.authUser?.role !== 'admin') {
        return res.status(401).json({ ok: false, error: 'Unauthorized.' });
    }
    try {
        const recipients = typeof req.query.recipients === 'string'
            ? req.query.recipients.split(/[;,]+/).map((r) => r.trim()).filter(Boolean)
            : [];
        await (0, moStockShortageReportService_1.sendDailyMoStockShortageReport)(recipients);
        return res.json({ ok: true, message: 'Daily MO stock shortage report dispatched successfully.' });
    }
    catch (error) {
        return res.status(500).json({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
});
router.all('/jobs/cleanup-mismatch-chatter', async (req, res) => {
    const token = getWebhookToken(req);
    const authorized = (await isAuthorizedCronRequest(token)) || (await isAuthorizedPoBillCronRequest(token)) || (Boolean(env_1.env.ODOO_WEBHOOK_TOKEN) && token === env_1.env.ODOO_WEBHOOK_TOKEN);
    if (!authorized && req.authUser?.role !== 'admin') {
        return res.status(401).json({ ok: false, error: 'Unauthorized.' });
    }
    try {
        const result = await (0, boardIntakeSyncService_1.cleanPreexistingMismatchChatter)();
        return res.json({ ok: true, deletedCount: result.deletedCount, deletedIds: result.deletedIds });
    }
    catch (error) {
        return res.status(500).json({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
});
router.all('/jobs/sale-order-invoice-payment-check', async (req, res) => {
    const token = getWebhookToken(req);
    const authorized = (await isAuthorizedCronRequest(token)) ||
        (await isAuthorizedPoBillCronRequest(token)) ||
        (Boolean(env_1.env.ODOO_WEBHOOK_TOKEN) && token === env_1.env.ODOO_WEBHOOK_TOKEN);
    if (!authorized && req.authUser?.role !== 'admin') {
        return res.status(401).json({ ok: false, error: 'Unauthorized.' });
    }
    try {
        const dryRun = String(req.query.dryRun || req.body?.dryRun || '').toLowerCase() === 'true';
        const lookbackDays = Number(req.query.lookbackDays || req.body?.lookbackDays || 0) || undefined;
        const summary = await (0, saleOrderInvoicePaymentReminderService_1.runSaleOrderInvoicePaymentSweep)({ dryRun, lookbackDays });
        return res.json({
            ok: true,
            dryRun,
            scannedOrders: summary.scannedOrders,
            poTriggeredChecked: summary.poTriggeredChecked,
            nonPo48hChecked: summary.nonPo48hChecked,
            waiting48hCount: summary.waiting48hCount,
            compliantCount: summary.compliantCount,
            missingInvoiceCount: summary.missingInvoiceCount,
            draftInvoiceOnlyCount: summary.draftInvoiceOnlyCount,
            missingPaymentCount: summary.missingPaymentCount,
            activitiesCreated: summary.activitiesCreated,
            activitiesAlreadyOpen: summary.activitiesAlreadyOpen,
            activitiesClosed: summary.activitiesClosed,
        });
    }
    catch (error) {
        return res.status(500).json({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
});
exports.default = router;
