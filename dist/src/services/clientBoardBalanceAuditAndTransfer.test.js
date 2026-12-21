"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const clientBoardBalanceService_1 = require("./clientBoardBalanceService");
(0, node_test_1.default)('buildClientBoardBalanceReport computes per-SO logged vs actual used vs balance and applies deliver_out & client_transfer', () => {
    const intakeRows = [
        {
            id: 'log-1',
            product_id: 10,
            product_name: 'White Particle 18mm',
            partner_id: 100,
            customer_name: 'ALPHA INTERIORS',
            quantity: 12,
            actor_name: 'Operator A',
            vehicle_registration: null,
            arrival_date: '2026-12-20',
            arrival_time: '09:00',
            gate: 'Main',
            is_purchase: 0,
            purchase_order_reference: null,
            status: 'synced',
            reverted_at: null,
            created_at: '2026-12-20 09:00:00',
            synced_at: '2026-12-20 09:01:00',
        },
    ];
    const usageRows = [
        {
            id: 'proc-1',
            mo_id: 5001,
            mo_name: 'WH/MO/07310',
            origin: 'S04260',
            partner_id: 100,
            partner_name: 'ALPHA INTERIORS',
            product_id: 10,
            product_name: 'White Particle 18mm',
            qty_needed: 10,
            qty_reserved: 10,
            qty_missing: 0,
            status: 'loaded',
            loaded_at: '2026-12-20 10:00:00',
            loaded_by: 'Operator A',
            is_mo_closed: 1,
            no_backorder_closed: 0,
            created_at: '2026-12-20 08:00:00',
            updated_at: '2026-12-20 12:00:00',
        },
    ];
    // Operator closed MO and actually used 9 boards (out of 12 came in -> balance 3 before transfers)
    const moCloseLogs = [
        {
            id: 'mo-close:5001:10',
            mo_id: 5001,
            mo_name: 'WH/MO/07310',
            sales_order: 'S04260',
            partner_id: 100,
            client_name: 'ALPHA INTERIORS',
            product_id: 10,
            product_name: 'White Particle 18mm',
            boards_in: 12,
            boards_used: 9,
            boards_balance: 3,
            closed_by: 'Operator A',
            closed_at: '2026-12-20 14:00:00',
        },
    ];
    // 1 delivered out to Alpha, 2 transferred from Alpha to Beta Interiors
    const transfers = [
        {
            id: 'bbt-1',
            transfer_type: 'deliver_out',
            from_partner_id: 100,
            from_client_name: 'ALPHA INTERIORS',
            from_sales_order: 'S04260',
            to_partner_id: 0,
            to_client_name: '',
            to_sales_order: '',
            product_id: 10,
            product_name: 'White Particle 18mm',
            quantity: 1,
            notes: 'Driver pickup',
            actor_name: 'Supervisor',
            created_at: '2026-12-21 10:00:00',
        },
        {
            id: 'bbt-2',
            transfer_type: 'client_transfer',
            from_partner_id: 100,
            from_client_name: 'ALPHA INTERIORS',
            from_sales_order: 'S04260',
            to_partner_id: 200,
            to_client_name: 'BETA INTERIORS',
            to_sales_order: 'S04275',
            product_id: 10,
            product_name: 'White Particle 18mm',
            quantity: 2,
            notes: 'Reallocated remaining sheets',
            actor_name: 'Supervisor',
            created_at: '2026-12-21 11:00:00',
        },
    ];
    const report = (0, clientBoardBalanceService_1.buildClientBoardBalanceReport)(intakeRows, usageRows, '2026-12-21T12:00:00Z', {
        moCloseLogs,
        transfers,
        claimedSoByLogId: { 'log-1': 'S04260' },
    });
    const alpha = report.clients.find((c) => c.partnerId === 100);
    const beta = report.clients.find((c) => c.partnerId === 200);
    strict_1.default.ok(alpha, 'Alpha Interiors should be in report');
    strict_1.default.equal(alpha.totalIn, 12);
    strict_1.default.equal(alpha.totalUsed, 9);
    strict_1.default.equal(alpha.totalTransferredOut, 3);
    strict_1.default.equal(alpha.balance, 0);
    strict_1.default.equal(alpha.salesOrderAudit.length, 1);
    strict_1.default.equal(alpha.salesOrderAudit[0].salesOrder, 'S04260');
    strict_1.default.equal(alpha.salesOrderAudit[0].boardsLoggedIn, 12);
    strict_1.default.equal(alpha.salesOrderAudit[0].boardsUsedActual, 9);
    strict_1.default.equal(alpha.salesOrderAudit[0].boardsTransferredOut, 3);
    strict_1.default.equal(alpha.salesOrderAudit[0].balance, 0);
    strict_1.default.equal(alpha.salesOrderAudit[0].hasClosedAudit, true);
    strict_1.default.equal(alpha.transferHistory.length, 2);
    strict_1.default.ok(beta, 'Beta Interiors should receive transferred balance');
    strict_1.default.equal(beta.totalIn, 2);
    strict_1.default.equal(beta.totalUsed, 0);
    strict_1.default.equal(beta.balance, 2);
    strict_1.default.equal(beta.salesOrderAudit[0].salesOrder, 'S04275');
    strict_1.default.equal(beta.salesOrderAudit[0].boardsLoggedIn, 2);
    strict_1.default.equal(beta.salesOrderAudit[0].balance, 2);
    strict_1.default.equal(beta.transferHistory.length, 1);
    strict_1.default.equal(beta.transferHistory[0].direction, 'in');
});
