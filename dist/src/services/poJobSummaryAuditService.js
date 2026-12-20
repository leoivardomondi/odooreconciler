"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IMMEDIATE_PO_CONFIRMATION_WINDOW_MINUTES = exports.CHARLES_FOLLOWUP_EMAIL_LOG_MESSAGE = exports.CHARLES_WAIT_EMAIL_LOG_MESSAGE = exports.DEFAULT_CHARLES_EMAIL = exports.PO_JOB_SUMMARY_MISSING_ACTIVITY_SUMMARY = exports.PO_JOB_SUMMARY_DISCREPANCY_ACTIVITY_SUMMARY = void 0;
exports.isImmediatePoConfirmation = isImmediatePoConfirmation;
exports.resetCharlesAwaitJobSummaryEmailCache = resetCharlesAwaitJobSummaryEmailCache;
exports.resetConfirmedPoAuditSweepState = resetConfirmedPoAuditSweepState;
exports.doesSaleOrderLineRequireJobSummary = doesSaleOrderLineRequireJobSummary;
exports.doesSaleOrderRequireJobSummary = doesSaleOrderRequireJobSummary;
exports.extractSoNameFromOrigin = extractSoNameFromOrigin;
exports.findOdooUserByTerm = findOdooUserByTerm;
exports.resolveNotificationStakeholders = resolveNotificationStakeholders;
exports.comparePoLinesWithSheetMaterials = comparePoLinesWithSheetMaterials;
exports.auditPurchaseOrderAgainstJobSummary = auditPurchaseOrderAgainstJobSummary;
exports.auditLinkedPurchaseOrdersForSaleOrder = auditLinkedPurchaseOrdersForSaleOrder;
exports.runConfirmedPoAuditSweep = runConfirmedPoAuditSweep;
exports.maybeRunConfirmedPoAuditSweep = maybeRunConfirmedPoAuditSweep;
const db_1 = require("../models/db");
const repositories_1 = require("../models/repositories");
const boardProductClassifier_1 = require("./boardProductClassifier");
const logService_1 = require("./logService");
const mailTransport_1 = require("./mailTransport");
const odooActivityService_1 = require("./odooActivityService");
const jobSummaryReminderService_1 = require("./jobSummaryReminderService");
const odooClient_1 = require("./odooClient");
const poBillAutomationService_1 = require("./poBillAutomationService");
const multiJobSummaryCombiner_1 = require("./multiJobSummaryCombiner");
const helpers_1 = require("../utils/helpers");
const stockProcessingService_1 = require("./stockProcessingService");
const workOrderQuantityReconciliationService_1 = require("./workOrderQuantityReconciliationService");
const quotationSyncService_1 = require("./quotationSyncService");
exports.PO_JOB_SUMMARY_DISCREPANCY_ACTIVITY_SUMMARY = 'PO PROCUREMENT MISMATCH: CLARIFICATION NEEDED';
exports.PO_JOB_SUMMARY_MISSING_ACTIVITY_SUMMARY = 'AWAIT JOB SUMMARY ATTACHMENT BEFORE APPROVING PO';
exports.DEFAULT_CHARLES_EMAIL = 'charles@urbanvibeinteriordesign.co.ke';
exports.CHARLES_WAIT_EMAIL_LOG_MESSAGE = 'Emailed Charles to wait for Job Summary on confirmed PO';
exports.CHARLES_FOLLOWUP_EMAIL_LOG_MESSAGE = 'Emailed Charles with Job Summary audit outcome after waiting';
exports.IMMEDIATE_PO_CONFIRMATION_WINDOW_MINUTES = 30;
/**
 * Determines whether a PO audit represents an immediate PO confirmation (just confirmed
 * within the last 30 minutes via PO webhook or near-real-time sweep) vs. a later/older
 * check on an already-old PO or another trigger.
 *
 * Only immediate PO confirmations on POs with a connected Sales Order should email Charles
 * and create "CHARLES IS WAITING FOR JOB SUMMARY"; older checks and other triggers fall back
 * to the standard "UPLOAD JOB SUMMARY" activity.
 */
function isImmediatePoConfirmation(po, options) {
    const trigger = options?.triggerSource || 'manual';
    if (trigger !== 'po_webhook' && trigger !== 'background_sweep') {
        return false;
    }
    const nowMs = Number.isFinite(Number(options?.nowMs)) ? Number(options?.nowMs) : Date.now();
    const windowMinutes = Math.max(1, Number.isFinite(Number(options?.windowMinutes))
        ? Number(options?.windowMinutes)
        : exports.IMMEDIATE_PO_CONFIRMATION_WINDOW_MINUTES);
    const confirmedStamp = po.date_approve || po.date_order || null;
    const confirmedMs = (0, jobSummaryReminderService_1.parseOdooUtcDateMs)(confirmedStamp);
    if (confirmedMs <= 0) {
        // Only trust missing confirmation timestamp on a direct PO confirmation webhook
        return trigger === 'po_webhook';
    }
    const ageMs = nowMs - confirmedMs;
    // Allow tiny clock skew (-5 min) up to windowMinutes after confirmation
    return ageMs >= -5 * 60 * 1000 && ageMs <= windowMinutes * 60 * 1000;
}
const emailedCharlesPoKeys = new Set();
const emailedCharlesFollowUpPoKeys = new Set();
const auditedConfirmedPoWriteDates = new Map();
let lastConfirmedPoSweepMs = 0;
let initialConfirmedPoSweepDone = false;
let confirmedPoSweepInFlight = null;
const CONFIRMED_PO_SWEEP_INTERVAL_MS = 30 * 1000;
const CONFIRMED_PO_SWEEP_LOOKBACK_HOURS = 1;
const CONFIRMED_PO_INITIAL_LOOKBACK_HOURS = 24 * 7;
function resetCharlesAwaitJobSummaryEmailCache() {
    emailedCharlesPoKeys.clear();
    emailedCharlesFollowUpPoKeys.clear();
}
function resetConfirmedPoAuditSweepState() {
    auditedConfirmedPoWriteDates.clear();
    lastConfirmedPoSweepMs = 0;
    initialConfirmedPoSweepDone = false;
    confirmedPoSweepInFlight = null;
}
async function hasCharlesBeenEmailedForPo(poId, soId) {
    const key = `${soId}:${poId}`;
    if (emailedCharlesPoKeys.has(key)) {
        return true;
    }
    try {
        const row = await (0, db_1.queryOne)(`SELECT id FROM logs WHERE message = ? AND context_json LIKE ? AND context_json LIKE ? LIMIT 1`, [exports.CHARLES_WAIT_EMAIL_LOG_MESSAGE, `%"poId":${poId}%`, `%"soId":${soId}%`]);
        if (row?.id) {
            emailedCharlesPoKeys.add(key);
            return true;
        }
    }
    catch {
        // Non-blocking if DB is unavailable (e.g. unit tests)
    }
    return false;
}
async function sendCharlesAwaitJobSummaryEmail(params) {
    const candidateLogin = String(params.charlesUser?.login || '').trim();
    const recipient = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidateLogin)
        ? candidateLogin.toLowerCase()
        : exports.DEFAULT_CHARLES_EMAIL;
    const alreadySent = await hasCharlesBeenEmailedForPo(params.poId, params.soId);
    if (alreadySent) {
        return { sent: false, reason: 'already_sent', recipient };
    }
    const subject = `Wait for Job Summary: ${params.poName} (${params.soName})`;
    const text = [
        `Hello Charles,`,
        ``,
        `Purchase Order ${params.poName} has been confirmed for Sales Order ${params.soName} (${params.clientName || 'Client'}).`,
        `No Job Summary PDF has been uploaded to ${params.soName} yet.`,
        ``,
        `Please wait for the Job Summary PDF to be attached and audited before approving/releasing ${params.poName}.`,
        `An urgent Odoo activity ("${jobSummaryReminderService_1.CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY}") has been assigned to ${params.salespersonName} on ${params.soName}.`,
    ].join('\n');
    const html = `
    <div style="font-family:Arial,sans-serif;color:#0f172a;max-width:620px;line-height:1.55;">
      <h2 style="margin:0 0 10px;color:#b45309;">&#9888;&#65039; Please Wait for Job Summary Before Approving PO</h2>
      <p style="margin:0 0 12px;">Hello Charles,</p>
      <p style="margin:0 0 12px;">
        Purchase Order <strong>${params.poName}</strong> has been confirmed for Sales Order
        <strong>${params.soName}</strong>${params.clientName ? ` (${params.clientName})` : ''},
        but <strong>no Job Summary PDF has been uploaded yet</strong>.
      </p>
      <div style="padding:12px 14px;background:#fffbeb;border:1px solid #f59e0b;border-left:5px solid #d97706;border-radius:4px;margin:0 0 14px;">
        <strong>Action Required:</strong> Please hold and wait for the Job Summary PDF to be uploaded and checked against
        <strong>${params.poName}</strong> before approving or releasing this Purchase Order.
      </div>
      <p style="margin:0;color:#475569;font-size:13px;">
        An Odoo activity (<strong>${jobSummaryReminderService_1.CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY}</strong>) has been created for
        <strong>${params.salespersonName}</strong> on Sales Order <strong>${params.soName}</strong>.
      </p>
    </div>
  `;
    try {
        if (params.emailSender) {
            await params.emailSender({ to: recipient, subject, text, html });
        }
        else {
            const settings = await (0, repositories_1.getSettings)();
            await (0, mailTransport_1.sendMailWithConfig)(settings.mail, {
                to: recipient,
                subject,
                text,
                html,
            });
        }
        emailedCharlesPoKeys.add(`${params.soId}:${params.poId}`);
        await (0, logService_1.logEvent)('info', exports.CHARLES_WAIT_EMAIL_LOG_MESSAGE, {
            poId: params.poId,
            poName: params.poName,
            soId: params.soId,
            soName: params.soName,
            recipient,
            salespersonName: params.salespersonName,
        }).catch(() => undefined);
        return { sent: true, reason: 'sent', recipient };
    }
    catch (err) {
        await (0, logService_1.logEvent)('warn', 'Failed to email Charles to wait for Job Summary on confirmed PO', {
            poId: params.poId,
            poName: params.poName,
            soId: params.soId,
            soName: params.soName,
            recipient,
            error: err instanceof Error ? err.message : String(err),
        }).catch(() => undefined);
        return { sent: false, reason: 'failed', recipient };
    }
}
async function hasCharlesReceivedFollowUpForPo(poId, soId, outcome) {
    const key = `${soId}:${poId}:${outcome}`;
    if (emailedCharlesFollowUpPoKeys.has(key)) {
        return true;
    }
    try {
        const row = await (0, db_1.queryOne)(`SELECT id FROM logs WHERE message = ? AND context_json LIKE ? AND context_json LIKE ? AND context_json LIKE ? LIMIT 1`, [exports.CHARLES_FOLLOWUP_EMAIL_LOG_MESSAGE, `%"poId":${poId}%`, `%"soId":${soId}%`, `%"outcome":"${outcome}"%`]);
        if (row?.id) {
            emailedCharlesFollowUpPoKeys.add(key);
            return true;
        }
    }
    catch {
        // Non-blocking if DB unavailable
    }
    return false;
}
/**
 * Non-blocking follow-up email to Charles once the Job Summary PDF is uploaded and audited,
 * sent ONLY for POs where Charles was previously emailed to wait.
 */
async function sendCharlesAuditOutcomeFollowUpEmail(params) {
    const candidateLogin = String(params.charlesUser?.login || '').trim();
    const recipient = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidateLogin)
        ? candidateLogin.toLowerCase()
        : exports.DEFAULT_CHARLES_EMAIL;
    // Only send follow-up if Charles was previously emailed to wait for this PO
    const wasWaiting = await hasCharlesBeenEmailedForPo(params.poId, params.soId);
    if (!wasWaiting) {
        return { sent: false, reason: 'not_waiting', recipient };
    }
    const alreadySent = await hasCharlesReceivedFollowUpForPo(params.poId, params.soId, params.outcome);
    if (alreadySent) {
        return { sent: false, reason: 'already_sent', recipient };
    }
    const isMatch = params.outcome === 'verified_sufficient';
    const subject = isMatch
        ? `Job Summary Verified — OK to Approve ${params.poName} (${params.soName})`
        : `Job Summary Uploaded — MISMATCH on ${params.poName} (${params.soName}) — Hold Approval`;
    const bulletItems = isMatch ? params.verifiedItems : params.shortfalls;
    const text = isMatch
        ? [
            `Hello Charles,`,
            ``,
            `The Job Summary PDF has now been uploaded to Sales Order ${params.soName}${params.clientName ? ` (${params.clientName})` : ''}.`,
            `Purchase Order ${params.poName} MATCHES the Job Summary requirements — you may proceed with approval/release.`,
            ``,
            ...(bulletItems.length ? ['Verified items:', ...bulletItems.map((i) => `- ${i}`)] : []),
        ].join('\n')
        : [
            `Hello Charles,`,
            ``,
            `The Job Summary PDF has now been uploaded to Sales Order ${params.soName}${params.clientName ? ` (${params.clientName})` : ''},`,
            `however a PROCUREMENT MISMATCH was detected against Purchase Order ${params.poName}.`,
            `Please continue holding approval until the Buyer clarifies or corrects the discrepancy:`,
            ``,
            ...bulletItems.map((i) => `- ${i}`),
        ].join('\n');
    const html = isMatch
        ? `
      <div style="font-family:Arial,sans-serif;color:#0f172a;max-width:620px;line-height:1.55;">
        <h2 style="margin:0 0 10px;color:#059669;">&#9989; Job Summary Verified — OK to Approve PO</h2>
        <p style="margin:0 0 12px;">Hello Charles,</p>
        <p style="margin:0 0 12px;">
          The Job Summary PDF has been uploaded to Sales Order <strong>${params.soName}</strong>${params.clientName ? ` (${params.clientName})` : ''},
          and Purchase Order <strong>${params.poName}</strong> <strong>matches</strong> all board and edging requirements.
        </p>
        ${bulletItems.length ? `<ul style="margin:0 0 12px;padding-left:20px;">${bulletItems.map((i) => `<li>${i}</li>`).join('')}</ul>` : ''}
        <div style="padding:10px 14px;background:#ecfdf5;border:1px solid #34d399;border-left:5px solid #059669;border-radius:4px;">
          <strong>Status:</strong> Cleared — you may proceed with approving/releasing <strong>${params.poName}</strong>.
        </div>
      </div>
    `
        : `
      <div style="font-family:Arial,sans-serif;color:#0f172a;max-width:620px;line-height:1.55;">
        <h2 style="margin:0 0 10px;color:#dc2626;">&#9888;&#65039; Job Summary Uploaded — Mismatch Detected on PO</h2>
        <p style="margin:0 0 12px;">Hello Charles,</p>
        <p style="margin:0 0 12px;">
          The Job Summary PDF has been uploaded to Sales Order <strong>${params.soName}</strong>${params.clientName ? ` (${params.clientName})` : ''},
          but discrepancies were detected against Purchase Order <strong>${params.poName}</strong>:
        </p>
        <ul style="margin:0 0 12px;padding-left:20px;color:#991b1b;">${bulletItems.map((i) => `<li>${i}</li>`).join('')}</ul>
        <div style="padding:10px 14px;background:#fef2f2;border:1px solid #f87171;border-left:5px solid #dc2626;border-radius:4px;">
          <strong>Action Required:</strong> Please keep holding <strong>${params.poName}</strong> until the Buyer clarifies or corrects the mismatch in Odoo.
        </div>
      </div>
    `;
    try {
        if (params.emailSender) {
            await params.emailSender({ to: recipient, subject, text, html });
        }
        else {
            const settings = await (0, repositories_1.getSettings)();
            await (0, mailTransport_1.sendMailWithConfig)(settings.mail, {
                to: recipient,
                subject,
                text,
                html,
            });
        }
        emailedCharlesFollowUpPoKeys.add(`${params.soId}:${params.poId}:${params.outcome}`);
        await (0, logService_1.logEvent)('info', exports.CHARLES_FOLLOWUP_EMAIL_LOG_MESSAGE, {
            poId: params.poId,
            poName: params.poName,
            soId: params.soId,
            soName: params.soName,
            outcome: params.outcome,
            recipient,
        }).catch(() => undefined);
        return { sent: true, reason: 'sent', recipient };
    }
    catch (err) {
        await (0, logService_1.logEvent)('warn', 'Failed to send Charles Job Summary audit follow-up email', {
            poId: params.poId,
            poName: params.poName,
            soId: params.soId,
            soName: params.soName,
            outcome: params.outcome,
            recipient,
            error: err instanceof Error ? err.message : String(err),
        }).catch(() => undefined);
        return { sent: false, reason: 'failed', recipient };
    }
}
const JOB_SUMMARY_SERVICE_LINE_PATTERN = /\b(?:edge\s*band(?:ing)?\s*services?|cutting\s*services?|board\s*cutting|panel\s*cutting|sizing\s*services?|grooving|drilling|hinge\s*boring|cnc\b|routing\s*services?|lamination\s*services?|beveling|edging\s*services?|banding\s*services?)\b/i;
const PHYSICAL_GOOD_MATERIAL_PATTERN = /\b(?:rolls?|glue|adhesive|tape|strips?|bits?|blades?|screws?|hinges?|slides?|handles?|locks?|profiles?|pvc|melamine|mdf|particle|plywood|blockboard|backer|waterproof\s+panel|laminate\s+sheet|silicone|glass|mirror)\b/i;
const NON_PRODUCTION_SERVICE_PATTERN = /\b(?:transport|delivery|shipping|freight|consultation|rent)\b/i;
/**
 * Returns true if a Sales Order line represents a workshop/production service
 * (e.g. Cutting Service, Edge Banding Service, Grooving, Drilling) that requires
 * a Job Summary PDF, and false for physical goods/materials (e.g. Edge Band Rolls,
 * PVC edge bands, glue, raw boards, hardware, tools) sold without workshop services.
 */
function doesSaleOrderLineRequireJobSummary(line, productType) {
    if (line.display_type)
        return false;
    const label = [relationLabel(line.product_id), String(line.name || '')].filter(Boolean).join(' ').trim();
    if (!label)
        return false;
    // Explicit physical goods/materials (rolls, glue, boards, hardware, blades/bits, etc.)
    // without "service" in the name are goods, not workshop services.
    if ((PHYSICAL_GOOD_MATERIAL_PATTERN.test(label) || (0, boardProductClassifier_1.isBoardProductName)(label)) &&
        !/\bservice\b/i.test(label)) {
        return false;
    }
    // Workshop / cutting / edge-banding services (even when configured as MTO goods with BoMs in Odoo)
    if (JOB_SUMMARY_SERVICE_LINE_PATTERN.test(label)) {
        return true;
    }
    // Generic Odoo service products (excluding transport/delivery/consultation/rent)
    if (String(productType || '').toLowerCase() === 'service' && !NON_PRODUCTION_SERVICE_PATTERN.test(label)) {
        return true;
    }
    return false;
}
function doesSaleOrderRequireJobSummary(lines, productTypeById) {
    const productLines = (lines || []).filter((line) => !line.display_type && (line.product_id || line.name));
    // If no lines could be loaded, fail open so we don't silently hide genuine missing Job Summaries.
    if (productLines.length === 0)
        return true;
    return productLines.some((line) => {
        const pid = relationId(line.product_id);
        const pType = pid && productTypeById ? productTypeById.get(pid) : undefined;
        return doesSaleOrderLineRequireJobSummary(line, pType);
    });
}
function relationLabel(value) {
    return Array.isArray(value) ? String(value[1]) : '';
}
function relationId(value) {
    return Array.isArray(value) ? Number(value[0]) : null;
}
/**
 * Extracts candidate Sales Order name from a PO origin field.
 * Handles patterns such as:
 * - "S02182"
 * - "S02182:WH/MO/05412"
 * - "WH/MO/05412" (will need MO resolution)
 */
function extractSoNameFromOrigin(origin) {
    const trimmed = String(origin || '').trim();
    if (!trimmed)
        return null;
    // Direct SO match (e.g. S02182, SO0012, S12345)
    const soMatch = trimmed.match(/\b(S\d{4,}|SO\d{3,})\b/i);
    if (soMatch) {
        return soMatch[1].toUpperCase();
    }
    return null;
}
const ODOO_USER_TERM_CACHE_TTL_MS = 30 * 60 * 1000;
const odooUserByTermCache = new Map();
const odooUserByIdCache = new Map();
/**
 * Searches Odoo for a user by name or login pattern.
 */
async function findOdooUserByTerm(client, term) {
    const normalizedTerm = term.trim().toLowerCase();
    if (!normalizedTerm) {
        return null;
    }
    const cached = odooUserByTermCache.get(normalizedTerm);
    if (cached && Date.now() - cached.fetchedAt < ODOO_USER_TERM_CACHE_TTL_MS) {
        return cached.user;
    }
    try {
        const users = await client.searchReadRecords('res.users', {
            domain: [
                '|',
                ['name', 'ilike', term],
                ['login', 'ilike', term],
            ],
            fields: ['id', 'name', 'login', 'partner_id'],
            limit: 1,
        });
        const u = users[0];
        const resolved = u
            ? {
                name: u.name,
                login: u.login,
                userId: u.id,
                partnerId: relationId(u.partner_id),
            }
            : null;
        odooUserByTermCache.set(normalizedTerm, {
            user: resolved,
            fetchedAt: Date.now(),
        });
        return resolved;
    }
    catch {
        return null;
    }
}
/**
 * Resolves the 4 key stakeholder recipients for reporting:
 * 1. Charles
 * 2. Leoivard Ongule
 * 3. Responsible Sales Person (from SO)
 * 4. Raphael Onyango
 */
async function resolveNotificationStakeholders(client, soUserId) {
    const searchTerms = ['Charles', 'Leoivard', 'Raphael'];
    const stakeholders = [];
    const partnerIdsSet = new Set();
    for (const term of searchTerms) {
        const u = await findOdooUserByTerm(client, term);
        if (u) {
            stakeholders.push(u);
            if (u.partnerId)
                partnerIdsSet.add(u.partnerId);
        }
    }
    // Add Salesperson if available (with 30m in-memory cache)
    if (soUserId) {
        try {
            const cachedById = odooUserByIdCache.get(soUserId);
            let resolvedSoUser;
            if (cachedById && Date.now() - cachedById.fetchedAt < ODOO_USER_TERM_CACHE_TTL_MS) {
                resolvedSoUser = cachedById.user;
            }
            else {
                const users = await client.readRecords('res.users', [soUserId], ['id', 'name', 'login', 'partner_id']);
                const soUser = users[0];
                resolvedSoUser = soUser
                    ? {
                        name: soUser.name,
                        login: soUser.login,
                        userId: soUser.id,
                        partnerId: relationId(soUser.partner_id),
                    }
                    : null;
                odooUserByIdCache.set(soUserId, { user: resolvedSoUser, fetchedAt: Date.now() });
            }
            if (resolvedSoUser && !stakeholders.some((s) => s.userId === resolvedSoUser.userId)) {
                stakeholders.push(resolvedSoUser);
                if (resolvedSoUser.partnerId)
                    partnerIdsSet.add(resolvedSoUser.partnerId);
            }
        }
        catch {
            // Non-blocking
        }
    }
    const mentionParts = stakeholders.map((s) => {
        if (s.partnerId) {
            return `<a href="#" data-oe-model="res.partner" data-oe-id="${s.partnerId}">@${s.name}</a>`;
        }
        return `@${s.name}`;
    });
    const mentionHtml = mentionParts.length > 0
        ? mentionParts.join(', ')
        : '@Charles, @Leoivard Ongule, @Salesperson, @Raphael Onyango';
    return {
        stakeholders,
        partnerIds: Array.from(partnerIdsSet),
        mentionHtml,
    };
}
/**
 * Compares PO orderlines with Job Summary requirements.
 * Rules:
 * - "Not less, but can be more" applies ONLY to edge banding products (meters >= required).
 * - Boards (particle board, MDF, etc.) MUST BE AN EXACT MATCH (orderedSheets === requiredSheets).
 *   Both under-ordering (shortfall) and over-ordering (excess) are flagged as mismatches.
 */
function comparePoLinesWithSheetMaterials(poLines, sheetMaterials, edgingItems = [], otherPoLines = [], options) {
    const allowOffcut = Boolean(options?.allowOffcutDifference);
    const shortfalls = [];
    const verified = [];
    const substrateMismatches = [];
    const details = [];
    // 1. Boards: MUST BE EXACT MATCH (not less, and NOT more)
    const assignedPoLines = (0, boardProductClassifier_1.assignBoardLinesToSheetMaterials)(poLines, sheetMaterials, (l) => relationLabel(l.product_id) || l.name || '');
    const assignedOtherPoLines = otherPoLines.length > 0
        ? (0, boardProductClassifier_1.assignBoardLinesToSheetMaterials)(otherPoLines, sheetMaterials, (l) => relationLabel(l.product_id) || l.name || '')
        : new Map();
    const substrateLabels = {
        mdf: 'MDF',
        particle: 'Particle Board',
        plywood: 'Plywood',
        block_board: 'Block Board',
        eco_board: 'Eco Board',
        hardboard: 'Hardboard',
        waterproof: 'Waterproof Board',
        other: 'Other Substrate',
    };
    for (const material of sheetMaterials) {
        const requiredSheets = material.sheets || 0;
        const matchingLines = assignedPoLines.get(material) || [];
        const orderedSheets = matchingLines.reduce((sum, l) => sum + (Number(l.product_qty) || 0), 0);
        const otherMatchingLines = assignedOtherPoLines.get(material) || [];
        const otherOrderedSheets = otherMatchingLines.reduce((sum, l) => sum + (Number(l.product_qty) || 0), 0);
        const totalOrderedAcrossOrder = orderedSheets + otherOrderedSheets;
        const label = `Board (${material.name} ${material.thickness_mm ? `${material.thickness_mm}mm` : ''})`;
        const matAttr = (0, boardProductClassifier_1.extractBoardAttributes)(material.name);
        const allAssignedLines = [...matchingLines, ...otherMatchingLines];
        const mismatchedLines = allAssignedLines.filter((line) => {
            const lineName = relationLabel(line.product_id) || line.name || '';
            const lineAttr = (0, boardProductClassifier_1.extractBoardAttributes)(lineName);
            if (matAttr.substrate === 'other' || lineAttr.substrate === 'other')
                return false;
            if (matAttr.substrate === lineAttr.substrate)
                return false;
            const isBackerPair = (lineName.toLowerCase().includes('backer') || lineAttr.substrate === 'hardboard') &&
                (material.name.toLowerCase().includes('backer') || matAttr.substrate === 'hardboard');
            return !isBackerPair;
        });
        const hasSubstrateMismatch = mismatchedLines.length > 0;
        if (hasSubstrateMismatch) {
            for (const line of mismatchedLines) {
                const lineName = relationLabel(line.product_id) || line.name || '';
                const lineAttr = (0, boardProductClassifier_1.extractBoardAttributes)(lineName);
                const reqSub = substrateLabels[matAttr.substrate] || matAttr.substrate;
                const ordSub = substrateLabels[lineAttr.substrate] || lineAttr.substrate;
                substrateMismatches.push({
                    materialName: material.name,
                    requiredSubstrate: reqSub,
                    orderedName: lineName,
                    orderedSubstrate: ordSub,
                    requiredQty: requiredSheets,
                    orderedQty: Number(line.product_qty) || totalOrderedAcrossOrder,
                    thickness: material.thickness_mm ? `${material.thickness_mm}mm` : null,
                    color: matAttr.colorFamily,
                });
                shortfalls.push(`Substrate Mismatch on ${label}: Job Summary specifies ${reqSub} (${material.name}, ${requiredSheets} sheet(s)), but PO ordered ${ordSub} (${lineName}, ${Number(line.product_qty) || totalOrderedAcrossOrder} sheet(s)). Panel labels and edging specs will conflict with physical boards on the production floor.`);
            }
        }
        if (otherOrderedSheets > 0) {
            if (orderedSheets === 0) {
                if (otherOrderedSheets === requiredSheets) {
                    if (!hasSubstrateMismatch) {
                        verified.push(`${label}: Job Summary requires ${requiredSheets} sheet(s) (Procured on other linked PO: ${otherOrderedSheets} sheet(s) — Verified match).`);
                    }
                }
                else if (otherOrderedSheets < requiredSheets) {
                    const shortfallCount = Math.round((requiredSheets - otherOrderedSheets) * 100) / 100;
                    shortfalls.push(`${label}: 0 sheet(s) on this PO (${otherOrderedSheets} sheet(s) on other linked PO, required: ${requiredSheets} sheets — Overall Shortfall: ${shortfallCount} sheet(s)).`);
                }
                else {
                    const excessCount = Math.round((otherOrderedSheets - requiredSheets) * 100) / 100;
                    shortfalls.push(`${label}: 0 sheet(s) on this PO (${otherOrderedSheets} sheet(s) on other linked PO, required: ${requiredSheets} sheets — Overall Excess: ${excessCount} sheet(s)).`);
                }
            }
            else {
                if (totalOrderedAcrossOrder === requiredSheets) {
                    if (!hasSubstrateMismatch) {
                        verified.push(`${label}: PO ordered ${orderedSheets} sheet(s) (${otherOrderedSheets} sheet(s) on other linked PO, Total: ${totalOrderedAcrossOrder}/${requiredSheets} sheet(s) — Verified match).`);
                    }
                }
                else if (totalOrderedAcrossOrder < requiredSheets) {
                    const shortfallCount = Math.round((requiredSheets - totalOrderedAcrossOrder) * 100) / 100;
                    if (allowOffcut && requiredSheets >= 2 && totalOrderedAcrossOrder === requiredSheets - 1 && !hasSubstrateMismatch) {
                        verified.push(`${label}: PO ordered ${orderedSheets} sheet(s) (${otherOrderedSheets} sheet(s) on other linked PO, Total: ${totalOrderedAcrossOrder}/${requiredSheets} sheet(s) — 1-sheet offcut allowance: final panel(s) acquired from workshop offcuts).`);
                    }
                    else {
                        shortfalls.push(`${label}: PO ordered ${orderedSheets} sheet(s) (${otherOrderedSheets} sheet(s) on other linked PO, Total: ${totalOrderedAcrossOrder}/${requiredSheets} sheets — Overall Shortfall: ${shortfallCount} sheet(s)).`);
                    }
                }
                else {
                    const excessCount = Math.round((totalOrderedAcrossOrder - requiredSheets) * 100) / 100;
                    shortfalls.push(`${label}: PO ordered ${orderedSheets} sheet(s) (${otherOrderedSheets} sheet(s) on other linked PO, Total: ${totalOrderedAcrossOrder}/${requiredSheets} sheets — Overall Excess: ${excessCount} sheet(s) — boards must match exactly).`);
                }
            }
        }
        else {
            if (orderedSheets < requiredSheets) {
                const shortfallCount = Math.round((requiredSheets - orderedSheets) * 100) / 100;
                if (allowOffcut && requiredSheets >= 2 && orderedSheets === requiredSheets - 1 && !hasSubstrateMismatch) {
                    verified.push(`${label}: PO ordered ${orderedSheets} sheet(s) vs Job Summary ${requiredSheets} sheet(s) (1-sheet offcut allowance: final panel(s) acquired from workshop offcuts, no procurement needed).`);
                }
                else {
                    shortfalls.push(`${label}: PO ordered ${orderedSheets} sheet(s), but Job Summary requires ${requiredSheets} sheet(s) (Shortfall: ${shortfallCount} sheet(s)).`);
                }
            }
            else if (orderedSheets > requiredSheets) {
                const excessCount = Math.round((orderedSheets - requiredSheets) * 100) / 100;
                shortfalls.push(`${label}: PO ordered ${orderedSheets} sheet(s), but Job Summary requires ${requiredSheets} sheet(s) (Excess: ${excessCount} sheet(s) — boards must match exactly).`);
            }
            else {
                if (!hasSubstrateMismatch) {
                    verified.push(`${label}: PO ordered ${orderedSheets} sheet(s) (Required: ${requiredSheets} sheet(s)).`);
                }
            }
        }
        const isBoardQtyMatched = totalOrderedAcrossOrder === requiredSheets ||
            (allowOffcut && requiredSheets >= 2 && totalOrderedAcrossOrder === requiredSheets - 1);
        details.push({
            itemType: 'board',
            materialName: material.name,
            thickness_mm: material.thickness_mm,
            requiredQty: requiredSheets,
            orderedQty: totalOrderedAcrossOrder,
            unit: 'sheet(s)',
            isMatch: isBoardQtyMatched && !hasSubstrateMismatch,
        });
    }
    // 2. Edge Banding: "Not less, but can be more"
    for (const item of edgingItems || []) {
        const requiredMeters = Math.round((item.length_mm || 0) / 1000);
        const normalizedColor = (0, stockProcessingService_1.normalizeColor)(item.color);
        const matchingLines = poLines.filter((line) => {
            const lineName = (relationLabel(line.product_id) || line.name || '').toLowerCase();
            if (!lineName.includes('edge band') && !lineName.includes('edging band') && !lineName.includes('edgebanding')) {
                return false;
            }
            return (0, stockProcessingService_1.normalizeColor)(lineName).includes(normalizedColor);
        });
        const otherMatchingLines = otherPoLines.filter((line) => {
            const lineName = (relationLabel(line.product_id) || line.name || '').toLowerCase();
            if (!lineName.includes('edge band') && !lineName.includes('edging band') && !lineName.includes('edgebanding')) {
                return false;
            }
            return (0, stockProcessingService_1.normalizeColor)(lineName).includes(normalizedColor);
        });
        const orderedThisPo = matchingLines.reduce((sum, l) => sum + (Number(l.product_qty) || 0), 0);
        const orderedOtherPos = otherMatchingLines.reduce((sum, l) => sum + (Number(l.product_qty) || 0), 0);
        const totalOrderedMeters = orderedThisPo + orderedOtherPos;
        if (totalOrderedMeters > 0 || poLines.some((l) => (relationLabel(l.product_id) || '').toLowerCase().includes('edge band'))) {
            const isSufficient = totalOrderedMeters >= requiredMeters;
            if (!isSufficient) {
                const shortfall = Math.round((requiredMeters - totalOrderedMeters) * 100) / 100;
                shortfalls.push(`Edge Banding (${item.color}): Ordered ${totalOrderedMeters}m${orderedOtherPos > 0 ? ` (this PO: ${orderedThisPo}m, other PO: ${orderedOtherPos}m)` : ''}, Job Summary requires ${requiredMeters}m — Short by ${shortfall}m.`);
            }
            else {
                verified.push(`Edge Banding (${item.color}): Ordered ${totalOrderedMeters}m${orderedOtherPos > 0 ? ` across linked POs` : ''} (Required: ${requiredMeters}m — Verified sufficient).`);
            }
            details.push({
                itemType: 'edge_banding',
                materialName: item.color,
                thickness_mm: item.thickness_mm,
                requiredQty: requiredMeters,
                orderedQty: totalOrderedMeters,
                unit: 'm',
                isMatch: isSufficient,
            });
        }
    }
    return {
        shortfalls,
        verified,
        hasShortfall: shortfalls.length > 0,
        substrateMismatches,
        details,
    };
}
/**
 * Audits a single Purchase Order against the linked Sales Order's Job Summary.
 * Rules:
 * - Runs strictly on confirmed Purchase Orders (state in 'purchase' or 'done').
 * - If Job Summary is not found on associated Sales Order: creates activity for Charles to await/request it before approving PO.
 * - If Job Summary is found: compares PO lines vs Job Summary.
 *   - Match: reports match to Charles, Leoivard Ongule, responsible salesperson, and Raphael Onyango as log notes.
 *   - Mismatch: creates urgent To-Do activity on PO assigned to Buyer seeking written clarification or correction,
 *     posts breakdown on PO chatter, and cross-alerts Sales Order chatter.
 */
async function auditPurchaseOrderAgainstJobSummary(client, purchaseOrderId, providedParsed, options) {
    let po = options?.preloadedPo;
    if (!po) {
        const orders = await client.readRecords('purchase.order', [purchaseOrderId], ['id', 'name', 'state', 'origin', 'company_id', 'user_id', 'create_uid', 'date_approve', 'date_order']);
        po = orders[0];
    }
    if (!po) {
        throw new Error(`Purchase Order ${purchaseOrderId} was not found in Odoo.`);
    }
    const companyId = relationId(po.company_id);
    if (companyId === 3 || String(po.name).startsWith('VA/')) {
        return {
            poId: po.id,
            poName: po.name,
            poState: po.state || null,
            soId: null,
            soName: null,
            hasShortfall: false,
            shortfalls: [],
            verifiedItems: [],
            actionTaken: 'skipped_excluded_company',
            summary: 'PO belongs to excluded company URBAN VIBE 2. Audit skipped.',
        };
    }
    // The whole PO audit operates on a confirmed Purchase Order ('purchase' or 'done')
    const isConfirmedPo = po.state === 'purchase' || po.state === 'done';
    if (!isConfirmedPo) {
        return {
            poId: po.id,
            poName: po.name,
            poState: po.state || null,
            soId: null,
            soName: null,
            hasShortfall: false,
            shortfalls: [],
            verifiedItems: [],
            actionTaken: 'skipped_unconfirmed_po',
            summary: `PO ${po.name} is in "${po.state}" state (not confirmed). Audit will execute once the PO is confirmed.`,
        };
    }
    const origin = String(po.origin || '').trim();
    let soNameCandidate = extractSoNameFromOrigin(origin);
    // If origin is an MO (e.g. WH/MO/05412), resolve MO origin to find the SO
    if (!soNameCandidate && origin.startsWith('WH/MO/')) {
        const mos = await client.searchReadRecords('mrp.production', {
            domain: [['name', '=', origin]],
            fields: ['id', 'name', 'origin'],
            limit: 1,
        });
        if (mos[0]?.origin) {
            soNameCandidate = extractSoNameFromOrigin(mos[0].origin);
        }
    }
    if (!soNameCandidate) {
        return {
            poId: po.id,
            poName: po.name,
            poState: po.state || null,
            soId: null,
            soName: null,
            hasShortfall: false,
            shortfalls: [],
            verifiedItems: [],
            actionTaken: 'no_so_origin',
            summary: `PO ${po.name} has no Sales Order origin specified (origin: "${origin || 'none'}").`,
        };
    }
    // Find Sales Order by name (reusing preloaded SO when provided)
    let so = options?.preloadedSo;
    if (!so) {
        const saleOrders = await client.searchReadRecords('sale.order', {
            domain: [['name', '=', soNameCandidate]],
            fields: ['id', 'name', 'user_id', 'create_uid', 'partner_id'],
            limit: 1,
        });
        so = saleOrders[0];
    }
    if (!so) {
        return {
            poId: po.id,
            poName: po.name,
            poState: po.state || null,
            soId: null,
            soName: soNameCandidate,
            hasShortfall: false,
            shortfalls: [],
            verifiedItems: [],
            actionTaken: 'no_so_origin',
            summary: `Linked Sales Order "${soNameCandidate}" was not found in Odoo.`,
        };
    }
    const soUserId = relationId(so.user_id);
    const soResponsibleUserId = soUserId || relationId(so.create_uid);
    const salespersonName = relationLabel(so.user_id) || relationLabel(so.create_uid) || 'Responsible Salesperson';
    const clientName = relationLabel(so.partner_id) || '';
    const buyerUserId = relationId(po.user_id) || relationId(po.create_uid);
    // Obtain Job Summary (comparing & combining multiple Job Summary PDFs if >1 are attached)
    let parsed = providedParsed || null;
    if (!parsed) {
        try {
            const combinedResult = await (0, multiJobSummaryCombiner_1.resolveCombinedJobSummaryFromOdooAttachments)(client, so.id, helpers_1.DEFAULT_PARSER_CONFIG);
            if (combinedResult?.combined) {
                parsed = combinedResult.combined;
            }
        }
        catch {
            // Fall back to local extraction history below
        }
    }
    if (!parsed) {
        const latestExtracted = await (0, repositories_1.getLatestExtractedResultByOrderId)(so.id);
        if (latestExtracted?.resultJson) {
            parsed = latestExtracted.resultJson;
        }
    }
    // CASE 1: Job Summary is NOT FOUND (and PO has a connected Sales Order `so`)
    // Rule:
    // - Immediate PO confirmation (within 30m of confirmation via PO webhook or near-real-time sweep):
    //   1. Email Charles to wait for the Job Summary PDF before approving/releasing the confirmed PO.
    //   2. ALWAYS create "CHARLES IS WAITING FOR JOB SUMMARY" on the Sales Order assigned to the
    //      responsible salesperson (superseding any generic "UPLOAD JOB SUMMARY" without duplicating).
    // - Older PO check or non-immediate trigger (e.g. boot/backfill check on an old PO):
    //   1. Do NOT email Charles and do NOT use "CHARLES IS WAITING FOR JOB SUMMARY".
    //   2. Create the standard "UPLOAD JOB SUMMARY" activity on the Sales Order for the responsible
    //      salesperson only if no open missing-Job-Summary activity already exists.
    // - In both cases: post at most ONE concise "Job Summary Required for PO ..." chatter note on the SO.
    if (!parsed || (!parsed.sheetMaterials?.length && !parsed.items?.length)) {
        if ((0, jobSummaryReminderService_1.isJobSummaryExcludedClientName)(clientName) || (0, jobSummaryReminderService_1.isJobSummaryExcludedClientName)(salespersonName)) {
            return {
                poId: po.id,
                poName: po.name,
                poState: po.state || null,
                soId: so.id,
                soName: so.name,
                hasShortfall: false,
                shortfalls: [],
                verifiedItems: [],
                actionTaken: 'skipped_excluded_client',
                summary: `Sales Order ${so.name} belongs to excluded client "${clientName || salespersonName}"; Job Summary request skipped.`,
            };
        }
        // Before requesting a Job Summary PDF, verify that the Sales Order actually contains
        // a workshop/production service (e.g. Cutting Service, Edge Banding Service).
        // Goods-only Sales Orders (such as "Edge Band Rolls 1mm (Off White)") do NOT require a Job Summary.
        try {
            const soLinesForCheck = options?.preloadedSoLines ??
                (await client.getSaleOrderLines(so.id).catch(() => []));
            if (soLinesForCheck.length > 0) {
                const productIds = [
                    ...new Set(soLinesForCheck
                        .filter((line) => !line.display_type)
                        .map((line) => relationId(line.product_id))
                        .filter((id) => Boolean(id))),
                ];
                const productTypeById = new Map();
                if (productIds.length > 0) {
                    const prodRecords = await client
                        .searchReadRecords('product.product', {
                        domain: [['id', 'in', productIds]],
                        fields: ['id', 'type'],
                        limit: productIds.length,
                    })
                        .catch(() => []);
                    for (const rec of prodRecords) {
                        if (rec?.id && rec.type) {
                            productTypeById.set(rec.id, String(rec.type));
                        }
                    }
                }
                if (!doesSaleOrderRequireJobSummary(soLinesForCheck, productTypeById)) {
                    return {
                        poId: po.id,
                        poName: po.name,
                        poState: po.state || null,
                        soId: so.id,
                        soName: so.name,
                        hasShortfall: false,
                        shortfalls: [],
                        verifiedItems: [],
                        actionTaken: 'skipped_goods_only',
                        summary: `Sales Order ${so.name} contains only goods (no cutting/edge-banding service lines); Job Summary is not required.`,
                    };
                }
            }
        }
        catch {
            // Non-fatal: continue with normal check if SO line inspection fails
        }
        return (0, jobSummaryReminderService_1.withSaleOrderMissingJsLock)(so.id, async () => {
            const immediatePoConfirm = isImmediatePoConfirmation(po, {
                triggerSource: options?.triggerSource,
                nowMs: options?.nowMs,
            });
            const charlesUser = immediatePoConfirm ? await findOdooUserByTerm(client, 'Charles') : null;
            const targetResponsibleUserId = soResponsibleUserId || buyerUserId || charlesUser?.userId || null;
            // Check open activities directly on the Sales Order
            const openSoActivities = await (0, odooActivityService_1.findOpenActivities)(client, {
                modelName: 'sale.order',
                recordId: so.id,
            }).catch(() => []);
            const existingCharlesWaitingActivity = openSoActivities.find((act) => (0, odooActivityService_1.stripSummaryTimestamp)(String(act.summary || '')).includes(jobSummaryReminderService_1.CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY.toLowerCase()));
            const existingAnyMissingJsSoActivity = openSoActivities.find((act) => (0, jobSummaryReminderService_1.isMissingJobSummaryActivitySummary)(act.summary));
            let activityCreated = false;
            let activityId = null;
            let activitySummaryUsed = immediatePoConfirm
                ? jobSummaryReminderService_1.CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY
                : jobSummaryReminderService_1.JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY;
            if (immediatePoConfirm) {
                activityId = existingCharlesWaitingActivity?.id || null;
                if (targetResponsibleUserId && !existingCharlesWaitingActivity) {
                    // Supersede any generic open missing-JS activity on the SO so there is strictly 1 clean urgent activity
                    const genericSoActivityIds = openSoActivities
                        .filter((act) => (0, jobSummaryReminderService_1.isMissingJobSummaryActivitySummary)(act.summary))
                        .map((act) => act.id);
                    if (genericSoActivityIds.length > 0) {
                        await (0, odooActivityService_1.closeActivities)(client, genericSoActivityIds, `Superseded by urgent "${jobSummaryReminderService_1.CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY}" activity for confirmed PO ${po.name}.`).catch(() => undefined);
                    }
                    const createdId = await (0, odooActivityService_1.createTodoActivity)(client, {
                        modelName: 'sale.order',
                        recordId: so.id,
                        userId: targetResponsibleUserId,
                        summary: jobSummaryReminderService_1.CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY,
                        noteLines: [
                            `Purchase Order ${po.name} is confirmed for Sales Order ${so.name}, and Charles is waiting for the Job Summary PDF before approving/releasing the PO.`,
                            `Please attach the Job Summary PDF ASAP in this Sales Order's log notes.`,
                        ],
                    });
                    (0, jobSummaryReminderService_1.recordMissingJobSummaryActivityCreated)(so.id, createdId);
                    activityCreated = true;
                    activityId = createdId;
                }
                else if (existingCharlesWaitingActivity) {
                    (0, jobSummaryReminderService_1.recordMissingJobSummaryActivityCreated)(so.id, existingCharlesWaitingActivity.id);
                }
            }
            else {
                // Older PO check or non-immediate trigger: use normal UPLOAD JOB SUMMARY without duplicating
                activityId = existingAnyMissingJsSoActivity?.id || null;
                if (targetResponsibleUserId && !existingAnyMissingJsSoActivity) {
                    const createdId = await (0, odooActivityService_1.createTodoActivity)(client, {
                        modelName: 'sale.order',
                        recordId: so.id,
                        userId: targetResponsibleUserId,
                        summary: jobSummaryReminderService_1.JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY,
                        noteLines: [
                            `Sales Order: ${so.name} (linked to confirmed Purchase Order ${po.name})`,
                            `No matching Job Summary PDF was found. Please attach the Job Summary PDF ASAP in this log note area.`,
                        ],
                    });
                    (0, jobSummaryReminderService_1.recordMissingJobSummaryActivityCreated)(so.id, createdId);
                    activityCreated = true;
                    activityId = createdId;
                }
                else if (existingAnyMissingJsSoActivity) {
                    activitySummaryUsed = String(existingAnyMissingJsSoActivity.summary || jobSummaryReminderService_1.JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY);
                    (0, jobSummaryReminderService_1.recordMissingJobSummaryActivityCreated)(so.id, existingAnyMissingJsSoActivity.id);
                }
            }
            // Only email Charles on immediate PO confirmation (not on old PO catch-up checks or other triggers)
            const charlesEmailResult = immediatePoConfirm
                ? await sendCharlesAwaitJobSummaryEmail({
                    poId: po.id,
                    poName: po.name,
                    soId: so.id,
                    soName: so.name,
                    clientName,
                    salespersonName,
                    charlesUser,
                    emailSender: options?.emailSender,
                })
                : { sent: false, reason: 'not_immediate_po_confirmation', recipient: exports.DEFAULT_CHARLES_EMAIL };
            // Post ONLY ONE clean "Job Summary Required for PO ..." note on the Sales Order chatter (never mirrored from PO chatter)
            const soNoteResult = await (0, jobSummaryReminderService_1.postSingleMissingJobSummarySaleOrderNote)(client, {
                saleOrderId: so.id,
                poName: po.name,
            });
            await (0, logService_1.logEvent)('warn', 'PO audit: Job Summary not found on associated Sales Order', {
                poId: po.id,
                poName: po.name,
                soId: so.id,
                soName: so.name,
                triggerSource: options?.triggerSource || 'manual',
                immediatePoConfirm,
                assignedUserId: targetResponsibleUserId,
                salespersonName,
                activitySummary: activitySummaryUsed,
                activityCreated,
                activityId,
                charlesEmailSent: charlesEmailResult.sent,
                charlesEmailReason: charlesEmailResult.reason,
                charlesEmailRecipient: charlesEmailResult.recipient,
                soNotePosted: soNoteResult.posted,
            });
            return {
                poId: po.id,
                poName: po.name,
                poState: po.state || null,
                soId: so.id,
                soName: so.name,
                hasShortfall: true,
                shortfalls: [`Job Summary not found for associated Sales Order ${so.name}.`],
                verifiedItems: [],
                actionTaken: 'no_job_summary_found',
                summary: immediatePoConfirm
                    ? activityCreated
                        ? `No Job Summary found for ${so.name}. Emailed Charles (${charlesEmailResult.reason}) and created "${jobSummaryReminderService_1.CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY}" activity for ${salespersonName} on ${so.name}.`
                        : `No Job Summary found for ${so.name}. Emailed Charles (${charlesEmailResult.reason}); "${jobSummaryReminderService_1.CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY}" activity already open on ${so.name}.`
                    : activityCreated
                        ? `No Job Summary found for ${so.name} (older PO check for ${po.name}). Created standard "${jobSummaryReminderService_1.JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY}" activity for ${salespersonName} on ${so.name}.`
                        : `No Job Summary found for ${so.name} (older PO check for ${po.name}). Missing Job Summary activity already open on ${so.name}.`,
            };
        });
    }
    // CASE 2: Job Summary IS FOUND — Close any open missing-JS activities on this PO and the SO
    try {
        const [openPoMissingJsActivities, openSoActivities] = await Promise.all([
            (0, odooActivityService_1.findOpenActivities)(client, {
                modelName: 'purchase.order',
                recordId: po.id,
                summary: exports.PO_JOB_SUMMARY_MISSING_ACTIVITY_SUMMARY,
            }).catch(() => []),
            (0, odooActivityService_1.findOpenActivities)(client, {
                modelName: 'sale.order',
                recordId: so.id,
            }).catch(() => []),
        ]);
        const matchingSoIds = openSoActivities
            .filter((act) => (0, jobSummaryReminderService_1.isMissingJobSummaryActivitySummary)(act.summary))
            .map((act) => act.id);
        const idsToClose = [...new Set([...openPoMissingJsActivities.map((a) => a.id), ...matchingSoIds])];
        if (idsToClose.length > 0) {
            await (0, odooActivityService_1.closeActivities)(client, idsToClose, `Job Summary PDF was uploaded to associated Sales Order ${so.name}. Procurement audit completed.`);
        }
    }
    catch {
        // Non-critical activity close failure
    }
    // Compare PO lines first so we can share fetched PO/SO lines with work order reconciliation
    const poLines = options?.preloadedPoLines ?? (await (0, poBillAutomationService_1.getPurchaseOrderLines)(client, po.id));
    // Search for any other confirmed POs linked to this Sales Order (multi-PO procurement support)
    let otherPoLines = options?.preloadedOtherPoLines ?? [];
    if (options?.preloadedOtherPoLines === undefined) {
        try {
            const linkedPos = await client.searchReadRecords('purchase.order', {
                domain: [
                    ['origin', 'ilike', so.name],
                    ['state', 'in', ['purchase', 'done']],
                    ['id', '!=', po.id],
                ],
                fields: ['id', 'name'],
                limit: 20,
            });
            if (linkedPos.length > 0) {
                const fetched = await Promise.all(linkedPos.map((p) => (0, poBillAutomationService_1.getPurchaseOrderLines)(client, p.id).catch(() => [])));
                otherPoLines = fetched.flat();
            }
        }
        catch {
            // Non-blocking
        }
    }
    let soLines = options?.preloadedSoLines;
    let allowOffcutDifference = false;
    try {
        if (!soLines) {
            soLines = await client.searchReadRecords('sale.order.line', {
                domain: [['order_id', '=', so.id]],
                fields: ['id', 'product_id', 'product_uom_qty', 'display_type', 'name'],
                limit: 100,
            });
        }
        const soComp = (0, quotationSyncService_1.compareQuotationLinesWithJobSummary)(soLines, parsed);
        if (!soComp.hasShortfall && soComp.offcutAllowances.length > 0) {
            allowOffcutDifference = true;
        }
    }
    catch {
        // Non-blocking
    }
    // Reconcile cutting work order and MO quantities with Job Summary requirements & approved PO
    // (reusing the already-fetched SO and PO lines so we avoid redundant per-MO Odoo RPCs)
    if (!options?.skipWorkOrderReconciliation) {
        try {
            await (0, workOrderQuantityReconciliationService_1.reconcileWorkOrderQuantitiesForSaleOrder)(client, so.id, {
                parsedJobSummary: parsed,
                soName: so.name,
                preloadedSoLines: soLines,
                preloadedPoLines: [...poLines, ...otherPoLines].map((line) => ({
                    id: line.id,
                    product_id: line.product_id || false,
                    product_qty: Number(line.product_qty || 0),
                })),
            });
        }
        catch (reconcileErr) {
            await (0, logService_1.logEvent)('warn', 'Failed to reconcile work order quantities during PO audit', {
                poId: po.id,
                soId: so.id,
                error: reconcileErr instanceof Error ? reconcileErr.message : String(reconcileErr),
            });
        }
    }
    const comparison = comparePoLinesWithSheetMaterials(poLines, parsed.sheetMaterials || [], parsed.items || [], otherPoLines, { allowOffcutDifference });
    if (comparison.hasShortfall) {
        // Resolve the 4 key stakeholders: Charles, Leoivard Ongule, Salesperson, Raphael Onyango
        const { partnerIds, mentionHtml } = await resolveNotificationStakeholders(client, soUserId);
        // MISMATCH DETECTED
        // User Rule: "if there is a mismatch report and create activity seeking clarrification in writing explaining the mismatch or correction to be done. Creates an urgent To-Do Activity on the PO assigned to the Buyer (res.users). Posts a breakdown note in the PO Chatter detailing the shortfall... Posts a cross-alert note on the Sales Order Chatter"
        if (buyerUserId) {
            const existing = await (0, odooActivityService_1.findOpenActivities)(client, {
                modelName: 'purchase.order',
                recordId: po.id,
                summary: exports.PO_JOB_SUMMARY_DISCREPANCY_ACTIVITY_SUMMARY,
            });
            if (existing.length === 0) {
                await (0, odooActivityService_1.createTodoActivity)(client, {
                    modelName: 'purchase.order',
                    recordId: po.id,
                    userId: buyerUserId,
                    summary: exports.PO_JOB_SUMMARY_DISCREPANCY_ACTIVITY_SUMMARY,
                    noteLines: [
                        `Purchase Order: ${po.name} (linked to Sales Order ${so.name})`,
                        `Discrepancy detected between PO lines and Job Summary requirements:`,
                        ...comparison.shortfalls.map((s) => `• ${s}`),
                        `Please provide written clarification explaining the mismatch or take corrective action before approving/releasing.`,
                    ],
                });
            }
        }
        // Build dedicated Substrate Mismatch warning if core materials conflict
        let substrateMismatchHtml = '';
        if (comparison.substrateMismatches && comparison.substrateMismatches.length > 0) {
            const rows = comparison.substrateMismatches.map((m) => `<tr>` +
                `<td style="padding:6px;border-bottom:1px solid #fde68a;font-weight:bold;">${m.materialName}</td>` +
                `<td style="padding:6px;border-bottom:1px solid #fde68a;color:#b45309;"><strong>${m.requiredSubstrate}</strong> (${m.requiredQty} sheets)</td>` +
                `<td style="padding:6px;border-bottom:1px solid #fde68a;color:#15803d;"><strong>${m.orderedSubstrate}</strong> (${m.orderedQty} sheets)</td>` +
                `</tr>`).join('');
            substrateMismatchHtml =
                `<div style="margin-top:10px;padding:12px 14px;background:#fffbeb;border:1px solid #f59e0b;border-left:6px solid #d97706;border-radius:4px;color:#92400e;line-height:1.5;">` +
                    `<p style="margin:0 0 6px 0;font-size:14px;font-weight:bold;color:#b45309;">` +
                    `⚠️ Technical Document Discrepancy: Board Type Mismatch (Optimizer vs PO)` +
                    `</p>` +
                    `<table style="width:100%;border-collapse:collapse;margin:8px 0;font-size:13px;">` +
                    `<tr style="background:#fef3c7;border-bottom:1px solid #fde68a;">` +
                    `<th style="padding:6px;text-align:left;">Material</th>` +
                    `<th style="padding:6px;text-align:left;">Job Summary (Optimizer)</th>` +
                    `<th style="padding:6px;text-align:left;">Purchase Order (Procured)</th>` +
                    `</tr>` +
                    `${rows}` +
                    `</table>` +
                    `<strong>🚨 Production Floor Risk:</strong> Panel labels printed from this Job Summary will display <em>MDF</em> while operators are cutting <em>Particle Board</em> (or vice-versa). This creates immediate confusion during cutting and halts edge banding.<br/><br/>` +
                    `<strong>Action Required:</strong>` +
                    `<ol style="margin:4px 0 0 16px;padding:0;">` +
                    `<li><strong>If Job Summary is incorrect (PO board is genuine):</strong> Designer/Optimizer must re-export the Job Summary with the matching board material name and re-attach to <strong>${so.name}</strong> so machine labels and edging specs match physical boards.</li>` +
                    `<li><strong>If PO is incorrect (Job Summary substrate is genuine):</strong> Buyer must amend PO <strong>${po.name}</strong> to the correct board substrate before cutting commences.</li>` +
                    `</ol>` +
                    `</div>`;
        }
        // Post breakdown note in the PO Chatter if not already alerted (dedupeSnippet checks Odoo once internally)
        await client.postModelChatterMessage('purchase.order', po.id, `<p><strong>⚠️ Job Summary Procurement Mismatch Alert:</strong></p>` +
            `<p><strong>Stakeholders Alerted:</strong> ${mentionHtml}</p>` +
            `<p>Discrepancies found between Purchase Order <strong>${po.name}</strong> and Job Summary for <strong>${so.name}</strong>:</p>` +
            `<ul>${comparison.shortfalls.map((s) => `<li>${s}</li>`).join('')}</ul>` +
            substrateMismatchHtml +
            `<p><em>An activity has been created seeking written clarification or correction before approving this Purchase Order.</em></p>`, partnerIds, { skipSoSync: true, dedupeSnippet: 'Job Summary Procurement Mismatch Alert' });
        // Cross-alert note on Sales Order chatter if not already alerted
        await client.postModelChatterMessage('sale.order', so.id, `<p><strong>⚠️ PO Procurement Discrepancy on ${po.name}:</strong></p>` +
            `<p>The following mismatch was flagged on confirmed Purchase Order <strong>${po.name}</strong>:</p>` +
            `<ul>${comparison.shortfalls.map((s) => `<li>${s}</li>`).join('')}</ul>` +
            substrateMismatchHtml, undefined, { skipSoSync: true, dedupeSnippet: `PO Procurement Discrepancy on ${po.name}` });
        await (0, logService_1.logEvent)('warn', 'PO procurement mismatch detected against Job Summary', {
            poId: po.id,
            poName: po.name,
            soId: so.id,
            soName: so.name,
            shortfalls: comparison.shortfalls,
        });
        // Non-blocking follow-up email to Charles if he was previously emailed to wait (0ms added to PO matching)
        const followUpPromise = (async () => {
            const charlesUser = await findOdooUserByTerm(client, 'Charles').catch(() => null);
            await sendCharlesAuditOutcomeFollowUpEmail({
                poId: po.id,
                poName: po.name,
                soId: so.id,
                soName: so.name,
                clientName,
                outcome: 'shortfall_alert',
                verifiedItems: comparison.verified,
                shortfalls: comparison.shortfalls,
                charlesUser,
                emailSender: options?.emailSender,
            });
        })().catch(() => undefined);
        if (options?.awaitFollowUpEmail) {
            await followUpPromise;
        }
        return {
            poId: po.id,
            poName: po.name,
            poState: po.state || null,
            soId: so.id,
            soName: so.name,
            hasShortfall: true,
            shortfalls: comparison.shortfalls,
            verifiedItems: comparison.verified,
            actionTaken: 'shortfall_alert',
            summary: `Procurement mismatch on PO ${po.name}: ${comparison.shortfalls.length} discrepancy item(s) found against ${so.name} Job Summary.`,
        };
    }
    // CASE 3: ALL ITEMS MATCH
    // User Rule: "If PO Sheets == Required Sheets: It marks procurement verified, report as a match between job summary and Purchase order for user Charles and Leoivard Ongule and the responsible sales person, and Raphael Onyango in odoo, as log notes"
    const existingConfirmations = await client.searchReadRecords('mail.message', {
        domain: [
            ['model', '=', 'purchase.order'],
            ['res_id', '=', po.id],
            ['body', 'ilike', 'Procurement Match Confirmed'],
        ],
        fields: ['id', 'body'],
        limit: 1,
    }).catch(() => []);
    if (existingConfirmations.length === 0) {
        const { partnerIds, mentionHtml } = await resolveNotificationStakeholders(client, soUserId);
        await client.postModelChatterMessage('purchase.order', po.id, `<p><strong>✅ Procurement Match Confirmed</strong></p>` +
            `<p>Procurement quantities on Purchase Order <strong>${po.name}</strong> match the Job Summary of Sales Order <strong>${so.name}</strong>.</p>` +
            `<p><strong>Stakeholders Notified:</strong> ${mentionHtml}</p>` +
            `<ul>${comparison.verified.map((v) => `<li>${v}</li>`).join('')}</ul>`, partnerIds, { skipSoSync: true, dedupeSnippet: 'Procurement Match Confirmed' });
        // Confirmation on Sales Order chatter
        await client.postModelChatterMessage('sale.order', so.id, `<p><strong>✅ Procurement Match Confirmed:</strong> Purchase Order <strong>${po.name}</strong> sheet and edging quantities match the Job Summary.</p>`, undefined, { skipSoSync: true, checkExisting: true, dedupeSnippet: `Purchase Order ${po.name} sheet and edging quantities match` });
        await (0, logService_1.logEvent)('info', 'PO procurement quantities verified against Job Summary', {
            poId: po.id,
            poName: po.name,
            soId: so.id,
            soName: so.name,
            verifiedItems: comparison.verified,
        });
    }
    // Non-blocking follow-up email to Charles if he was previously emailed to wait (0ms added to PO matching)
    const verifiedFollowUpPromise = (async () => {
        const charlesUser = await findOdooUserByTerm(client, 'Charles').catch(() => null);
        await sendCharlesAuditOutcomeFollowUpEmail({
            poId: po.id,
            poName: po.name,
            soId: so.id,
            soName: so.name,
            clientName,
            outcome: 'verified_sufficient',
            verifiedItems: comparison.verified,
            shortfalls: [],
            charlesUser,
            emailSender: options?.emailSender,
        });
    })().catch(() => undefined);
    if (options?.awaitFollowUpEmail) {
        await verifiedFollowUpPromise;
    }
    return {
        poId: po.id,
        poName: po.name,
        poState: po.state || null,
        soId: so.id,
        soName: so.name,
        hasShortfall: false,
        shortfalls: [],
        verifiedItems: comparison.verified,
        actionTaken: 'verified_sufficient',
        summary: `PO ${po.name} procurement verified: all board and edging quantities match ${so.name} Job Summary requirements.`,
    };
}
/**
 * Given a Sales Order, finds all linked Purchase Orders and audits them against the Job Summary.
 */
async function auditLinkedPurchaseOrdersForSaleOrder(client, saleOrderId, parsed, _saleOrderName, options) {
    let so = options?.preloadedOrder;
    if (!so) {
        const saleOrders = await client.readRecords('sale.order', [saleOrderId], ['id', 'name', 'user_id', 'partner_id']);
        so = saleOrders[0];
    }
    if (!so)
        return [];
    const poFields = ['id', 'name', 'state', 'origin', 'company_id', 'user_id', 'create_uid'];
    // Search POs where origin contains the SO name
    const candidatePos = await client.searchReadRecords('purchase.order', {
        domain: [
            ['origin', 'ilike', so.name],
            ['state', 'in', ['purchase', 'done']], // Only audit confirmed POs
        ],
        fields: poFields,
        limit: 20,
    });
    // Also check MOs linked to this SO to find POs ordered via MO
    const mos = await client.searchReadRecords('mrp.production', {
        domain: [
            ['origin', '=', so.name],
            ['state', 'not in', ['cancel']],
        ],
        fields: ['id', 'name'],
        limit: 20,
    });
    if (mos.length > 0) {
        const moNames = mos.map((m) => m.name);
        const moPos = await client.searchReadRecords('purchase.order', {
            domain: [
                ['origin', 'in', moNames],
                ['state', 'in', ['purchase', 'done']], // Only audit confirmed POs
            ],
            fields: poFields,
            limit: 20,
        });
        for (const p of moPos) {
            if (!candidatePos.some((c) => c.id === p.id)) {
                candidatePos.push(p);
            }
        }
    }
    if (candidatePos.length === 0) {
        return [];
    }
    const candidatePoIds = candidatePos.map((p) => p.id);
    const [preloadedSoLines, allCandidatePoLines] = await Promise.all([
        client
            .searchReadRecords('sale.order.line', {
            domain: [['order_id', '=', so.id]],
            fields: ['id', 'product_id', 'product_uom_qty', 'display_type', 'name'],
            limit: 100,
        })
            .catch(() => undefined),
        client
            .searchReadRecords('purchase.order.line', {
            domain: [['order_id', 'in', candidatePoIds]],
            fields: ['id', 'order_id', 'name', 'product_id', 'product_qty', 'price_unit', 'price_subtotal', 'price_total'],
            limit: Math.max(100, candidatePoIds.length * 40),
        })
            .catch(() => null),
    ]);
    const linesByPoId = new Map();
    if (allCandidatePoLines) {
        for (const line of allCandidatePoLines) {
            const poId = Array.isArray(line.order_id) ? Number(line.order_id[0]) : Number(line.order_id || 0);
            if (!poId)
                continue;
            const list = linesByPoId.get(poId) || [];
            list.push(line);
            linesByPoId.set(poId, list);
        }
    }
    const results = [];
    for (let index = 0; index < candidatePos.length; index += 1) {
        const p = candidatePos[index];
        try {
            const preloadedPoLines = allCandidatePoLines ? (linesByPoId.get(p.id) || []) : undefined;
            const preloadedOtherPoLines = allCandidatePoLines
                ? candidatePos.filter((other) => other.id !== p.id).flatMap((other) => linesByPoId.get(other.id) || [])
                : undefined;
            const res = await auditPurchaseOrderAgainstJobSummary(client, p.id, parsed, {
                preloadedPo: p,
                preloadedSo: so,
                preloadedSoLines,
                preloadedPoLines,
                preloadedOtherPoLines,
                skipWorkOrderReconciliation: Boolean(options?.skipWorkOrderReconciliation) || index > 0,
                triggerSource: 'so_job_summary',
            });
            results.push(res);
        }
        catch (err) {
            await (0, logService_1.logEvent)('error', `Failed to audit PO ${p.name} against Job Summary`, {
                poId: p.id,
                soId: saleOrderId,
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }
    return results;
}
/**
 * Background sweep of recently confirmed target-company Purchase Orders with an SO/MO origin.
 * Ensures that even if Odoo's PO webhook fails or never fires (for example P01502 / P01503 on S03993),
 * confirmed POs are still audited against their Sales Order's Job Summary — emailing Charles to wait
 * and creating "CHARLES IS WAITING FOR JOB SUMMARY" for the responsible person when no Job Summary exists,
 * or checking board quantity/substrate match when one already exists.
 */
async function runConfirmedPoAuditSweep(client, options = {}) {
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    const lookbackHours = Math.max(1, Number.isFinite(Number(options.lookbackHours))
        ? Number(options.lookbackHours)
        : CONFIRMED_PO_SWEEP_LOOKBACK_HOURS);
    const maxPos = Math.max(10, Number(options.maxPos) || 80);
    const sinceDate = (0, helpers_1.formatOdooDateTime)(new Date(nowMs - lookbackHours * 60 * 60 * 1000));
    const targetCompanyId = await client.getTargetCompanyIdValue().catch(() => 1);
    const pos = await client.searchReadRecords('purchase.order', {
        domain: [
            ['company_id', '=', targetCompanyId],
            ['state', 'in', ['purchase', 'done']],
            ['origin', '!=', false],
            ['write_date', '>=', sinceDate],
        ],
        fields: ['id', 'name', 'state', 'origin', 'company_id', 'user_id', 'create_uid', 'write_date', 'date_approve', 'date_order'],
        limit: maxPos,
        order: 'write_date desc, id desc',
    });
    const eligiblePos = pos.filter((po) => {
        const companyId = relationId(po.company_id);
        if (companyId === 3 || String(po.name || '').startsWith('VA/'))
            return false;
        const origin = String(po.origin || '').trim();
        if (!origin)
            return false;
        return Boolean(extractSoNameFromOrigin(origin)) || origin.startsWith('WH/MO/');
    });
    let auditedPos = 0;
    let noJobSummaryCount = 0;
    let mismatchCount = 0;
    let verifiedCount = 0;
    let failedCount = 0;
    const auditedPoNames = [];
    for (const po of eligiblePos) {
        const stamp = String(po.write_date || po.date_order || 'seen');
        if (!options.forceReaudit && auditedConfirmedPoWriteDates.get(po.id) === stamp) {
            continue;
        }
        try {
            const res = await auditPurchaseOrderAgainstJobSummary(client, po.id, undefined, {
                preloadedPo: {
                    ...po,
                    origin: String(po.origin || ''),
                },
                emailSender: options.emailSender,
                triggerSource: 'background_sweep',
                nowMs,
            });
            auditedConfirmedPoWriteDates.set(po.id, stamp);
            auditedPos += 1;
            auditedPoNames.push(po.name);
            if (res.actionTaken === 'no_job_summary_found') {
                noJobSummaryCount += 1;
            }
            else if (res.actionTaken === 'shortfall_alert') {
                mismatchCount += 1;
            }
            else if (res.actionTaken === 'verified_sufficient') {
                verifiedCount += 1;
            }
        }
        catch (err) {
            failedCount += 1;
            await (0, logService_1.logEvent)('warn', 'Confirmed PO background audit sweep failed for PO', {
                poId: po.id,
                poName: po.name,
                error: err instanceof Error ? err.message : String(err),
            }).catch(() => undefined);
        }
    }
    return {
        ran: true,
        scannedPos: pos.length,
        eligiblePos: eligiblePos.length,
        auditedPos,
        noJobSummaryCount,
        mismatchCount,
        verifiedCount,
        failedCount,
        auditedPoNames,
    };
}
/**
 * Throttled wrapper (every 5 minutes, with a 7-day initial lookback on startup) safe to call
 * from the 90s fast watcher without competing for the PO Bill / Sales Order Scheduler lock.
 */
async function maybeRunConfirmedPoAuditSweep(client, options = {}) {
    if ((0, odooClient_1.isOdooTrafficPaused)()) {
        return {
            ran: false,
            skippedReason: 'odoo_traffic_paused',
            scannedPos: 0,
            eligiblePos: 0,
            auditedPos: 0,
            noJobSummaryCount: 0,
            mismatchCount: 0,
            verifiedCount: 0,
            failedCount: 0,
            auditedPoNames: [],
        };
    }
    if (confirmedPoSweepInFlight) {
        return confirmedPoSweepInFlight;
    }
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    if (lastConfirmedPoSweepMs > 0 && nowMs - lastConfirmedPoSweepMs < CONFIRMED_PO_SWEEP_INTERVAL_MS) {
        return {
            ran: false,
            skippedReason: 'cooldown',
            scannedPos: 0,
            eligiblePos: 0,
            auditedPos: 0,
            noJobSummaryCount: 0,
            mismatchCount: 0,
            verifiedCount: 0,
            failedCount: 0,
            auditedPoNames: [],
        };
    }
    const lookbackHours = initialConfirmedPoSweepDone
        ? CONFIRMED_PO_SWEEP_LOOKBACK_HOURS
        : CONFIRMED_PO_INITIAL_LOOKBACK_HOURS;
    lastConfirmedPoSweepMs = nowMs;
    confirmedPoSweepInFlight = runConfirmedPoAuditSweep(client, {
        lookbackHours,
        nowMs,
    })
        .then((res) => {
        initialConfirmedPoSweepDone = true;
        return res;
    })
        .finally(() => {
        confirmedPoSweepInFlight = null;
    });
    return confirmedPoSweepInFlight;
}
