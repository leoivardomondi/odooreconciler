"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BOARD_BALANCE_PIN_COOKIE = void 0;
exports.createBoardBalancePinToken = createBoardBalancePinToken;
exports.verifyBoardBalancePinToken = verifyBoardBalancePinToken;
exports.readBoardBalancePinSession = readBoardBalancePinSession;
const node_crypto_1 = __importDefault(require("node:crypto"));
const express_1 = require("express");
const clientBoardBalanceService_1 = require("../services/clientBoardBalanceService");
const operatorPinVerificationService_1 = require("../services/operatorPinVerificationService");
const repositories_1 = require("../models/repositories");
const logService_1 = require("../services/logService");
const env_1 = require("../utils/env");
const router = (0, express_1.Router)();
exports.BOARD_BALANCE_PIN_COOKIE = 'uv_board_balance_pin';
const PIN_SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes
function getPinSigningSecret() {
    const secret = String(env_1.env.APP_SESSION_SECRET || env_1.env.APP_ENCRYPTION_KEY || '').trim();
    return secret || 'urban-vibe-board-balances-pin-fallback-secret';
}
function parseCookies(cookieHeader) {
    const out = {};
    if (!cookieHeader)
        return out;
    for (const part of cookieHeader.split(';')) {
        const idx = part.indexOf('=');
        if (idx <= 0)
            continue;
        const key = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        if (key) {
            try {
                out[key] = decodeURIComponent(val);
            }
            catch {
                out[key] = val;
            }
        }
    }
    return out;
}
function createBoardBalancePinToken(operator, nowMs = Date.now()) {
    const payload = {
        operatorId: Number(operator.id),
        operatorName: String(operator.name || '').trim() || `Operator #${operator.id}`,
        workEmail: operator.workEmail ? String(operator.workEmail).trim().toLowerCase() : null,
        iat: nowMs,
        exp: nowMs + PIN_SESSION_TTL_MS,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = node_crypto_1.default
        .createHmac('sha256', getPinSigningSecret())
        .update(`board-balance-pin:${encoded}`)
        .digest('base64url');
    return `${encoded}.${sig}`;
}
function verifyBoardBalancePinToken(token, nowMs = Date.now()) {
    if (!token || typeof token !== 'string')
        return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0)
        return null;
    const encoded = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    if (!encoded || !sig)
        return null;
    const expectedSig = node_crypto_1.default
        .createHmac('sha256', getPinSigningSecret())
        .update(`board-balance-pin:${encoded}`)
        .digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !node_crypto_1.default.timingSafeEqual(sigBuf, expectedBuf)) {
        return null;
    }
    try {
        const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
        if (!parsed || typeof parsed.operatorId !== 'number' || typeof parsed.exp !== 'number') {
            return null;
        }
        if (parsed.exp <= nowMs) {
            return null;
        }
        return parsed;
    }
    catch {
        return null;
    }
}
function readBoardBalancePinSession(req, nowMs = Date.now()) {
    const cookies = parseCookies(req.headers.cookie);
    return verifyBoardBalancePinToken(cookies[exports.BOARD_BALANCE_PIN_COOKIE], nowMs);
}
function setBoardBalancePinCookie(req, res, token) {
    const isSecure = Boolean(req.secure || String(req.get('x-forwarded-proto') || '').includes('https'));
    const parts = [
        `${exports.BOARD_BALANCE_PIN_COOKIE}=${encodeURIComponent(token)}`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${Math.floor(PIN_SESSION_TTL_MS / 1000)}`,
    ];
    if (isSecure)
        parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
}
function clearBoardBalancePinCookie(req, res) {
    const isSecure = Boolean(req.secure || String(req.get('x-forwarded-proto') || '').includes('https'));
    const parts = [
        `${exports.BOARD_BALANCE_PIN_COOKIE}=`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        'Max-Age=0',
    ];
    if (isSecure)
        parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
}
async function handleBoardBalancesPage(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const pinSession = readBoardBalancePinSession(req);
    const errorMessage = typeof req.query.error === 'string' ? req.query.error.trim() : '';
    if (!pinSession) {
        res.render('board-balances', {
            pageTitle: 'Client Board Balances',
            appName: env_1.env.APP_NAME,
            unlocked: false,
            operator: null,
            report: null,
            customers: [],
            errorMessage,
            initialSearch: typeof req.query.q === 'string' ? req.query.q.trim() : '',
        });
        return;
    }
    try {
        const [report, mirrorCustomers] = await Promise.all([
            (0, clientBoardBalanceService_1.getClientBoardBalanceReport)(),
            (0, repositories_1.getCustomerPartnerMirror)().catch(() => []),
        ]);
        const customers = (mirrorCustomers || [])
            .map((c) => ({ id: Number(c.partner_id || c.id || 0), name: String(c.name || '').trim() }))
            .filter((c) => c.id > 0 && c.name)
            .sort((a, b) => a.name.localeCompare(b.name));
        res.render('board-balances', {
            pageTitle: 'Client Board Balances',
            appName: env_1.env.APP_NAME,
            unlocked: true,
            operator: pinSession,
            report,
            customers,
            errorMessage,
            initialSearch: typeof req.query.q === 'string' ? req.query.q.trim() : '',
        });
    }
    catch (err) {
        console.error('[boardBalances] Failed to load client board balance report:', err);
        res.status(500).render('error', {
            pageTitle: 'Error Loading Board Balances',
            errorMessage: 'Could not load client board balances. Please try again shortly.',
            details: [err instanceof Error ? err.message : String(err)],
        });
    }
}
async function handleVerifyBoardBalancePin(req, res) {
    const wantsJson = Boolean(req.xhr || req.headers.accept?.includes('application/json') || req.is('json'));
    const pin = String(req.body?.pin || '').trim();
    if (!pin || !/^\d{4,8}$/.test(pin)) {
        const message = 'Please enter your 4-digit user attendance PIN.';
        if (wantsJson) {
            res.status(400).json({ ok: false, code: 'invalid_pin_format', message });
            return;
        }
        res.redirect(`/board-balances?error=${encodeURIComponent(message)}`);
        return;
    }
    try {
        const operator = await (0, operatorPinVerificationService_1.verifyEmployeeAttendancePin)(pin);
        if (!operator) {
            const message = 'Invalid PIN. Please enter your valid Odoo attendance PIN.';
            if (wantsJson) {
                res.status(401).json({ ok: false, code: 'invalid_pin', message });
                return;
            }
            res.redirect(`/board-balances?error=${encodeURIComponent(message)}`);
            return;
        }
        const token = createBoardBalancePinToken(operator);
        setBoardBalancePinCookie(req, res, token);
        void (0, logService_1.logEvent)('info', 'Client board balances page unlocked via user PIN', {
            operatorId: operator.id,
            operatorName: operator.name,
            workEmail: operator.workEmail || null,
        }).catch(() => undefined);
        if (wantsJson) {
            res.json({
                ok: true,
                operator: { id: operator.id, name: operator.name },
                redirectUrl: '/board-balances',
            });
            return;
        }
        res.redirect('/board-balances');
    }
    catch (err) {
        const message = err instanceof Error ? err.message : 'Could not verify PIN right now.';
        if (wantsJson) {
            res.status(500).json({ ok: false, code: 'verify_failed', message });
            return;
        }
        res.redirect(`/board-balances?error=${encodeURIComponent(message)}`);
    }
}
function handleLockBoardBalances(req, res) {
    clearBoardBalancePinCookie(req, res);
    const wantsJson = Boolean(req.xhr || req.headers.accept?.includes('application/json') || req.is('json'));
    if (wantsJson) {
        res.json({ ok: true, locked: true });
        return;
    }
    res.redirect('/board-balances');
}
async function handleBoardBalancesData(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const pinSession = readBoardBalancePinSession(req);
    if (!pinSession) {
        res.status(401).json({
            ok: false,
            code: 'pin_required',
            message: 'Please enter your user PIN to view client board balances.',
        });
        return;
    }
    try {
        const report = await (0, clientBoardBalanceService_1.getClientBoardBalanceReport)();
        res.json({
            ok: true,
            operator: { id: pinSession.operatorId, name: pinSession.operatorName },
            report,
        });
    }
    catch (err) {
        res.status(500).json({
            ok: false,
            message: err instanceof Error ? err.message : 'Failed to load client board balances.',
        });
    }
}
async function handleBoardBalanceTransfer(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const pinSession = readBoardBalancePinSession(req);
    if (!pinSession) {
        res.status(401).json({
            ok: false,
            code: 'pin_required',
            message: 'Please unlock with your user PIN before transferring or delivering board balances.',
        });
        return;
    }
    try {
        const rawType = String(req.body?.transferType || '').trim();
        const transferType = rawType === 'client_transfer' ? 'client_transfer' : 'deliver_out';
        const quantity = Number(req.body?.quantity || 0);
        const fromPartnerId = Number(req.body?.fromPartnerId || 0);
        const fromClientName = String(req.body?.fromClientName || '').trim();
        const fromSalesOrder = String(req.body?.fromSalesOrder || '').trim();
        const toPartnerId = Number(req.body?.toPartnerId || 0);
        const toClientName = String(req.body?.toClientName || '').trim();
        const toSalesOrder = String(req.body?.toSalesOrder || '').trim();
        const productId = Number(req.body?.productId || 0);
        const productName = String(req.body?.productName || '').trim();
        const notes = String(req.body?.notes || '').trim();
        if (!Number.isFinite(quantity) || quantity <= 0) {
            res.status(400).json({ ok: false, message: 'Enter a valid quantity greater than 0.' });
            return;
        }
        if (!fromClientName || !productName) {
            res.status(400).json({ ok: false, message: 'Source client and board product are required.' });
            return;
        }
        if (transferType === 'client_transfer' && !toClientName) {
            res.status(400).json({ ok: false, message: 'Please select a destination client to transfer to.' });
            return;
        }
        const transfer = await (0, clientBoardBalanceService_1.createBoardBalanceTransfer)({
            transferType,
            fromPartnerId,
            fromClientName,
            fromSalesOrder,
            toPartnerId,
            toClientName,
            toSalesOrder,
            productId,
            productName,
            quantity,
            notes,
            actorName: pinSession.operatorName,
        });
        res.json({
            ok: true,
            transfer,
            message: transferType === 'client_transfer'
                ? `Transferred ${quantity} × ${productName} from ${fromClientName} to ${toClientName}.`
                : `Recorded delivery out of ${quantity} × ${productName} for ${fromClientName}.`,
        });
    }
    catch (err) {
        res.status(500).json({
            ok: false,
            message: err instanceof Error ? err.message : 'Failed to record board balance transfer.',
        });
    }
}
router.get('/board-balances', handleBoardBalancesPage);
router.get('/public/board-balances', handleBoardBalancesPage);
router.get('/shop-floor/board-balances', handleBoardBalancesPage);
router.post('/board-balances/verify-pin', handleVerifyBoardBalancePin);
router.post('/public/board-balances/verify-pin', handleVerifyBoardBalancePin);
router.post('/board-balances/lock', handleLockBoardBalances);
router.post('/public/board-balances/lock', handleLockBoardBalances);
router.get('/board-balances/data', handleBoardBalancesData);
router.get('/public/board-balances/data', handleBoardBalancesData);
router.post('/board-balances/transfer', handleBoardBalanceTransfer);
router.post('/public/board-balances/transfer', handleBoardBalanceTransfer);
exports.default = router;
