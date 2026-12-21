"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const boardIntakeSyncService_1 = require("./boardIntakeSyncService");
(0, node_test_1.default)('findSubstrateMismatchCandidatesForClient detects Beech Particle expected vs Beech MDF logged on that exact SO', () => {
    const candidates = (0, boardIntakeSyncService_1.findSubstrateMismatchCandidatesForClient)({
        loggedBoardName: 'Beech MDF 18mm',
        pendingProcesses: [
            { origin: 'S04250', mo_name: 'WH/MO/07300', product_name: 'Beech Particle 18mm', qty_needed: 6, qty_missing: 6 },
        ],
    });
    strict_1.default.equal(candidates.length, 1);
    strict_1.default.equal(candidates[0].soName, 'S04250');
    strict_1.default.equal(candidates[0].expectedBoard, 'Beech Particle 18mm');
    strict_1.default.equal(candidates[0].loggedBoard, 'Beech MDF 18mm');
    strict_1.default.equal(candidates[0].qtyNeeded, 6);
});
(0, node_test_1.default)('findSubstrateMismatchCandidatesForClient skips when the SO expects BOTH Beech Particle and Beech MDF, or when colors differ', () => {
    const bothExpected = (0, boardIntakeSyncService_1.findSubstrateMismatchCandidatesForClient)({
        loggedBoardName: 'Beech MDF 18mm',
        pendingProcesses: [
            { origin: 'S04250', mo_name: 'WH/MO/07300', product_name: 'Beech Particle 18mm', qty_needed: 6, qty_missing: 6 },
            { origin: 'S04250', mo_name: 'WH/MO/07301', product_name: 'Beech MDF 18mm', qty_needed: 4, qty_missing: 4 },
        ],
    });
    strict_1.default.equal(bothExpected.length, 0);
    const differentColor = (0, boardIntakeSyncService_1.findSubstrateMismatchCandidatesForClient)({
        loggedBoardName: 'White MDF 18mm',
        pendingProcesses: [
            { origin: 'S04250', mo_name: 'WH/MO/07300', product_name: 'Beech Particle 18mm', qty_needed: 6, qty_missing: 6 },
        ],
    });
    strict_1.default.equal(differentColor.length, 0);
});
(0, node_test_1.default)('doesSaleOrderLinesMatchSubstrateMismatch verifies the SO order lines match Beech Particle and do not already have Beech MDF', () => {
    strict_1.default.equal((0, boardIntakeSyncService_1.doesSaleOrderLinesMatchSubstrateMismatch)([
        { product_id: [101, 'Cutting Beech Particle 18mm'], name: 'Cutting Beech Particle 18mm', display_type: false },
        { product_id: [102, 'Edge Banding Service Beech 1mm'], name: 'Edge Banding Service Beech 1mm', display_type: false },
    ], 'Beech Particle 18mm', 'Beech MDF 18mm'), true);
    // Already edited to Beech MDF -> do not alert
    strict_1.default.equal((0, boardIntakeSyncService_1.doesSaleOrderLinesMatchSubstrateMismatch)([
        { product_id: [101, 'Cutting Beech Particle 18mm'], name: 'Cutting Beech Particle 18mm', display_type: false },
        { product_id: [103, 'Cutting Beech MDF 18mm'], name: 'Cutting Beech MDF 18mm', display_type: false },
    ], 'Beech Particle 18mm', 'Beech MDF 18mm'), false);
});
