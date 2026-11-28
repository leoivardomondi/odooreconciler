"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const workOrderQuantityReconciliationService_1 = require("./workOrderQuantityReconciliationService");
const multiJobSummaryCombiner_1 = require("./multiJobSummaryCombiner");
const boardProductClassifier_1 = require("./boardProductClassifier");
(0, node_test_1.default)('isCuttingProductOrWorkOrder correctly identifies cutting products and operations', () => {
    // Positive cases (MO product names)
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)('Cutting White Mdf 18mm 6 panels'), true);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)('Cutting White MDF 18mm'), true);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)('Cutting - White MDF 18mm'), true);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)('CUTTING WHITE MDF 18MM'), true);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)('Cutting Chipboard 16mm'), true);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)('Cut panels'), true);
    // Positive cases (Work order operations)
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)(undefined, 'Table Saw Cutting'), true);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)(undefined, 'Panel Saw Operation'), true);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)(undefined, 'Sawing and grooving'), true);
    // Negative cases
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)('Edge Banding Service White'), false);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)('Hinges and Screws'), false);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)('Transport Delivery'), false);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)(undefined, 'Edge Banding Area'), false);
});
(0, node_test_1.default)('extractThicknessMm extracts thickness reliably', () => {
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.extractThicknessMm)('Cutting White Mdf 18mm 6 panels'), 18);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.extractThicknessMm)('WHITE MDF 18 mm'), 18);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.extractThicknessMm)('Particle Board 16mm'), 16);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.extractThicknessMm)('Plywood 9mm'), 9);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.extractThicknessMm)('No thickness board'), null);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.extractThicknessMm)(null), null);
});
(0, node_test_1.default)('findMatchingSheetMaterial matches MO product and components against Job Summary', () => {
    const sheetMaterials = [
        {
            name: 'WHITE MDF',
            thickness_mm: 18,
            sheets: 4,
            panels: 4,
            length_mm: 2440,
            width_mm: 1220,
        },
        {
            name: 'OAK VENEER',
            thickness_mm: 18,
            sheets: 2,
            panels: 2,
            length_mm: 2440,
            width_mm: 1220,
        },
    ];
    // Case 1: Match from MO product name ("Cutting White Mdf 18mm 6 panels")
    const match1 = (0, workOrderQuantityReconciliationService_1.findMatchingSheetMaterial)({
        moProductName: 'Cutting White Mdf 18mm 6 panels',
        sheetMaterials,
    });
    strict_1.default.ok(match1);
    strict_1.default.equal(match1.material.name, 'WHITE MDF');
    strict_1.default.equal(match1.material.sheets, 4);
    // Case 2: Match from raw material component move
    const match2 = (0, workOrderQuantityReconciliationService_1.findMatchingSheetMaterial)({
        moProductName: 'Cutting Operation',
        componentNames: ['OAK VENEER 18mm', 'Contact Adhesive'],
        sheetMaterials,
    });
    strict_1.default.ok(match2);
    strict_1.default.equal(match2.material.name, 'OAK VENEER');
    strict_1.default.equal(match2.material.sheets, 2);
    // Case 3: Single sheet material fallback
    const singleMaterial = [
        {
            name: 'GREY PARTICLE',
            thickness_mm: 16,
            sheets: 5,
            panels: 5,
            length_mm: 2440,
            width_mm: 1220,
        },
    ];
    const match3 = (0, workOrderQuantityReconciliationService_1.findMatchingSheetMaterial)({
        moProductName: 'Generic Cutting Job',
        sheetMaterials: singleMaterial,
    });
    strict_1.default.ok(match3);
    strict_1.default.equal(match3.material.name, 'GREY PARTICLE');
    strict_1.default.equal(match3.material.sheets, 5);
});
(0, node_test_1.default)('determineTargetCuttingQuantity derives required sheets/panels accurately', () => {
    const material = {
        name: 'WHITE MDF',
        thickness_mm: 18,
        sheets: 4,
        panels: 4,
        length_mm: 2440,
        width_mm: 1220,
    };
    const parsedJobSummary = {
        items: [],
        sectionFound: true,
        sectionText: '',
        rawText: '',
        logs: [],
        optimizedSheets: 4,
        totalPanels: 4,
        sheetMaterials: [material],
    };
    // Case 1: Primary from matched material sheets
    const qty1 = (0, workOrderQuantityReconciliationService_1.determineTargetCuttingQuantity)({
        matchedMaterial: material,
        parsedJobSummary,
    });
    strict_1.default.equal(qty1, 4);
    // Case 2: Approved PO quantity confirms 4
    const qty2 = (0, workOrderQuantityReconciliationService_1.determineTargetCuttingQuantity)({
        matchedMaterial: material,
        parsedJobSummary,
        approvedPoQuantity: 4,
    });
    strict_1.default.equal(qty2, 4);
    // Case 3: Fallback to optimizedSheets when material has no explicit sheet count
    const qty3 = (0, workOrderQuantityReconciliationService_1.determineTargetCuttingQuantity)({
        matchedMaterial: { ...material, sheets: null, panels: null },
        parsedJobSummary: { ...parsedJobSummary, optimizedSheets: 3 },
    });
    strict_1.default.equal(qty3, 3);
    // Case 4: Offcut allowance via Sales Order: Job Summary has 4 sheets, but SO has 3
    // (Customer not charged for 4th board because small final panels are from workshop offcuts)
    const qty4 = (0, workOrderQuantityReconciliationService_1.determineTargetCuttingQuantity)({
        matchedMaterial: material, // 4 sheets
        parsedJobSummary,
        soBoardQuantity: 3,
    });
    strict_1.default.equal(qty4, 3, 'Must honor 3 full boards from Sales Order under offcut policy');
    // Case 5: Offcut allowance via Approved PO: Job Summary has 4 sheets, but approved PO ordered 3
    const qty5 = (0, workOrderQuantityReconciliationService_1.determineTargetCuttingQuantity)({
        matchedMaterial: material, // 4 sheets
        parsedJobSummary,
        approvedPoQuantity: 3,
    });
    strict_1.default.equal(qty5, 3, 'Must honor 3 full boards from approved PO under offcut policy');
});
(0, node_test_1.default)('reconcileWorkOrderQuantitiesForMo updates MO, work order, and component stock moves when Sales Order has 6 but Job Summary has 4', async () => {
    const writtenRecords = [];
    const calledMethods = [];
    const chatterMessages = [];
    // Mock OdooClient
    const mockClient = {
        searchReadRecords: async (model, options) => {
            if (model === 'mrp.production') {
                return [
                    {
                        id: 501,
                        name: 'WH/MO/00501',
                        product_id: [1052, 'Cutting White Mdf 18mm 6 panels'],
                        product_qty: 6,
                        qty_producing: 6,
                        qty_produced: 0,
                        state: 'confirmed',
                        origin: 'S02182',
                        company_id: [1, 'URBAN VIBE INTERIOR DESIGN COMPANY LTD'],
                    },
                ];
            }
            if (model === 'stock.move') {
                return [
                    {
                        id: 881,
                        product_id: [843, 'WHITE MDF 18mm'],
                        product_uom_qty: 6,
                        state: 'confirmed',
                    },
                ];
            }
            if (model === 'mrp.workorder') {
                return [
                    {
                        id: 701,
                        name: 'Table Saw Cutting',
                        qty_production: 6,
                        qty_producing: 6,
                        state: 'ready',
                    },
                ];
            }
            if (model === 'sale.order') {
                return [{ id: 301, name: 'S02182' }];
            }
            if (model === 'purchase.order') {
                return [];
            }
            return [];
        },
        writeRecord: async (model, ids, values) => {
            writtenRecords.push({ model, ids, values });
            return true;
        },
        callRecordMethod: async (model, method, ids) => {
            calledMethods.push({ model, method, ids });
            return true;
        },
        postModelChatterMessage: async (model, recordId, message) => {
            chatterMessages.push({ model, recordId, message });
            return 1;
        },
    };
    const parsedJobSummary = {
        items: [],
        sectionFound: true,
        sectionText: '',
        rawText: '',
        logs: [],
        optimizedSheets: 4,
        totalPanels: 4,
        sheetMaterials: [
            {
                name: 'WHITE MDF',
                thickness_mm: 18,
                sheets: 4,
                panels: 4,
                length_mm: 2440,
                width_mm: 1220,
            },
        ],
    };
    const result = await (0, workOrderQuantityReconciliationService_1.reconcileWorkOrderQuantitiesForMo)(mockClient, 501, {
        parsedJobSummary,
        soId: 301,
        soName: 'S02182',
    });
    strict_1.default.ok(result);
    strict_1.default.equal(result.actionTaken, 'updated_quantities');
    strict_1.default.equal(result.previousQty, 6);
    strict_1.default.equal(result.updatedQty, 4);
    strict_1.default.equal(result.workordersUpdated, 1);
    strict_1.default.equal(result.componentsUpdated, 1);
    // Verify mrp.production was written with product_qty = 4 and qty_producing = 4
    const moWrite = writtenRecords.find((w) => w.model === 'mrp.production');
    strict_1.default.ok(moWrite);
    strict_1.default.deepEqual(moWrite.ids, [501]);
    strict_1.default.equal(moWrite.values.product_qty, 4);
    strict_1.default.equal(moWrite.values.qty_producing, 4);
    // Verify mrp.workorder was written with qty_production = 4 and qty_producing = 4
    const woWrite = writtenRecords.find((w) => w.model === 'mrp.workorder');
    strict_1.default.ok(woWrite);
    strict_1.default.deepEqual(woWrite.ids, [701]);
    strict_1.default.equal(woWrite.values.qty_production, 4);
    strict_1.default.equal(woWrite.values.qty_producing, 4);
    // Verify stock.move was written with product_uom_qty = 4
    const moveWrite = writtenRecords.find((w) => w.model === 'stock.move');
    strict_1.default.ok(moveWrite);
    strict_1.default.deepEqual(moveWrite.ids, [881]);
    strict_1.default.equal(moveWrite.values.product_uom_qty, 4);
    // Verify action_assign was called on mrp.production
    const assignCall = calledMethods.find((c) => c.model === 'mrp.production' && c.method === 'action_assign');
    strict_1.default.ok(assignCall);
    strict_1.default.deepEqual(assignCall.ids, [501]);
    // Verify chatter notes were posted on MO and SO
    strict_1.default.ok(chatterMessages.some((c) => c.model === 'mrp.production' && c.recordId === 501));
    strict_1.default.ok(chatterMessages.some((c) => c.model === 'sale.order' && c.recordId === 301));
});
(0, node_test_1.default)('reconcileWorkOrderQuantitiesForMo skips closed orders and excluded company', async () => {
    // Case 1: Closed MO
    const closedMoClient = {
        searchReadRecords: async (model) => {
            if (model === 'mrp.production') {
                return [
                    {
                        id: 502,
                        name: 'WH/MO/00502',
                        product_id: [1052, 'Cutting White Mdf 18mm'],
                        product_qty: 6,
                        state: 'done',
                        company_id: [1, 'URBAN VIBE INTERIOR DESIGN COMPANY LTD'],
                    },
                ];
            }
            return [];
        },
    };
    const resClosed = await (0, workOrderQuantityReconciliationService_1.reconcileWorkOrderQuantitiesForMo)(closedMoClient, 502);
    strict_1.default.ok(resClosed);
    strict_1.default.equal(resClosed.actionTaken, 'skipped_closed_order');
    // Case 2: Excluded Company (Company 3, URBAN VIBE 2)
    const excludedCompanyClient = {
        searchReadRecords: async (model) => {
            if (model === 'mrp.production') {
                return [
                    {
                        id: 503,
                        name: 'VA/WH/MO/00503',
                        product_id: [1052, 'Cutting White Mdf 18mm'],
                        product_qty: 6,
                        state: 'confirmed',
                        company_id: [3, 'URBAN VIBE 2'],
                    },
                ];
            }
            return [];
        },
    };
    const resExcluded = await (0, workOrderQuantityReconciliationService_1.reconcileWorkOrderQuantitiesForMo)(excludedCompanyClient, 503);
    strict_1.default.ok(resExcluded);
    strict_1.default.equal(resExcluded.actionTaken, 'skipped_excluded_company');
});
(0, node_test_1.default)('Artec Interiors Job Summary 61: correctly matches 6mm, 9mm, and 18mm MOs without scrambling quantities', () => {
    const sheetMaterials = [
        {
            name: '6MM PLY',
            thickness_mm: 6,
            sheets: 2,
            panels: 18,
            length_mm: 2440,
            width_mm: 1220,
        },
        {
            name: '9MM PLY',
            thickness_mm: 9,
            sheets: 4,
            panels: 9,
            length_mm: 2440,
            width_mm: 1220,
        },
        {
            name: 'CAPPUCCINO WATERPROOF',
            thickness_mm: 18,
            sheets: 5,
            panels: 40,
            length_mm: 2440,
            width_mm: 1220,
        },
        {
            name: 'DARK GREY MDF',
            thickness_mm: 18,
            sheets: 5,
            panels: 56,
            length_mm: 2440,
            width_mm: 1220,
        },
        {
            name: 'WHITE MDF',
            thickness_mm: 16,
            sheets: 19,
            panels: 164,
            length_mm: 2440,
            width_mm: 1220,
        },
    ];
    // MO 1: WH/MO/05554 (Cutting White Mdf 6mm, qty 2)
    const match6mm = (0, workOrderQuantityReconciliationService_1.findMatchingSheetMaterial)({
        moProductName: 'Cutting White Mdf 6mm',
        sheetMaterials,
        currentMoQty: 2,
    });
    strict_1.default.ok(match6mm);
    strict_1.default.equal(match6mm.material.name, '6MM PLY');
    strict_1.default.equal(match6mm.material.sheets, 2);
    // MO 2: WH/MO/05555 (Cutting White MDF 9mm, qty 4)
    const match9mm = (0, workOrderQuantityReconciliationService_1.findMatchingSheetMaterial)({
        moProductName: 'Cutting White MDF 9mm',
        sheetMaterials,
        currentMoQty: 4,
        excludedMaterialNames: [match6mm.material.name],
    });
    strict_1.default.ok(match9mm);
    strict_1.default.equal(match9mm.material.name, '9MM PLY');
    strict_1.default.equal(match9mm.material.sheets, 4);
    // MO 3: WH/MO/05558 (Cutting White MDF 18mm, qty 19)
    const match18mm = (0, workOrderQuantityReconciliationService_1.findMatchingSheetMaterial)({
        moProductName: 'Cutting White MDF 18mm',
        sheetMaterials,
        currentMoQty: 19,
        excludedMaterialNames: [match6mm.material.name, match9mm.material.name],
    });
    strict_1.default.ok(match18mm);
    strict_1.default.equal(match18mm.material.name, 'WHITE MDF');
    strict_1.default.equal(match18mm.material.sheets, 19);
});
(0, node_test_1.default)('reconcileWorkOrderQuantitiesForMo updates shop_floor_pending_processes and fulfills requirement when logged boards satisfy new target', async () => {
    const { execute, queryOne } = await Promise.resolve().then(() => __importStar(require('../models/db')));
    const { upsertPendingShopFloorProcesses, getPendingShopFloorProcesses } = await Promise.resolve().then(() => __importStar(require('../models/repositories')));
    const testMoId = 6235;
    const testProdId = 294;
    const key = `${testMoId}_${testProdId}`;
    await execute('DELETE FROM shop_floor_pending_processes WHERE mo_id = ?', [testMoId]);
    // Seed pending process: MO originally needed 8 boards, 6 were logged (leaving 2 balance unlogged)
    const initialPending = {
        id: key,
        process_type: 'board_intake',
        mo_id: testMoId,
        mo_name: 'WH/MO/05664',
        origin: 'S03686',
        partner_id: 539,
        partner_name: 'PAMBA INTERIORS',
        product_id: testProdId,
        product_name: 'Backer White MDF 3mm',
        qty_needed: 8,
        qty_reserved: 6,
        qty_missing: 2,
        status: 'pending',
        loaded_at: null,
        loaded_by: null,
        last_synced_at: new Date().toISOString(),
    };
    await upsertPendingShopFloorProcesses([initialPending]);
    // Verify initially pending
    const before = await getPendingShopFloorProcesses({ status: 'pending' });
    const pendingBefore = before.find((p) => p.id === key);
    strict_1.default.ok(pendingBefore);
    strict_1.default.equal(pendingBefore.qty_needed, 8);
    strict_1.default.equal(pendingBefore.qty_reserved, 6);
    strict_1.default.equal(pendingBefore.qty_missing, 2);
    // Mock OdooClient for MO 6235 currently having product_qty = 8
    const mockClient = {
        searchReadRecords: async (model) => {
            if (model === 'mrp.production') {
                return [
                    {
                        id: testMoId,
                        name: 'WH/MO/05664',
                        product_id: [597, 'Cutting Backer White Mdf 3mm'],
                        product_qty: 8,
                        state: 'confirmed',
                        origin: 'S03686',
                        move_raw_ids: [62882],
                        company_id: [1, 'URBAN VIBE INTERIOR DESIGN COMPANY LTD'],
                    },
                ];
            }
            if (model === 'mrp.workorder') {
                return [
                    {
                        id: 5801,
                        name: 'PAMBA INTERIORS - Cutting Backer White Mdf 3mm',
                        qty_production: 8,
                        qty_producing: 0,
                        state: 'ready',
                    },
                ];
            }
            if (model === 'stock.move') {
                return [
                    {
                        id: 62882,
                        product_id: [testProdId, 'Backer White MDF 3mm'],
                        product_uom_qty: 8,
                        quantity: 0,
                        state: 'confirmed',
                    },
                ];
            }
            return [];
        },
        readRecords: async () => [],
        writeRecord: async () => true,
        callRecordMethod: async () => true,
        postModelChatterMessage: async () => 1,
    };
    const parsedJobSummary = {
        items: [],
        sectionFound: true,
        sectionText: '',
        rawText: '',
        logs: [],
        optimizedSheets: 4,
        totalPanels: 4,
        sheetMaterials: [
            {
                name: 'BACKER WHITE',
                thickness_mm: 3,
                sheets: 4,
                panels: 4,
                length_mm: 2440,
                width_mm: 1220,
            },
        ],
    };
    // Run reconciliation
    const result = await (0, workOrderQuantityReconciliationService_1.reconcileWorkOrderQuantitiesForMo)(mockClient, testMoId, {
        parsedJobSummary,
        soId: 3837,
        soName: 'S03686',
    });
    strict_1.default.ok(result);
    strict_1.default.equal(result.actionTaken, 'updated_quantities');
    strict_1.default.equal(result.previousQty, 8);
    strict_1.default.equal(result.updatedQty, 4);
    // Check database state: shop_floor_pending_processes must now have qty_needed = 4, qty_missing = 0, status = 'loaded'
    const rowAfter = await queryOne('SELECT qty_needed, qty_reserved, qty_missing, status FROM shop_floor_pending_processes WHERE id = ?', [key]);
    strict_1.default.ok(rowAfter);
    strict_1.default.equal(rowAfter.qty_needed, 4, 'Target requirement must be adjusted to 4');
    strict_1.default.equal(rowAfter.qty_reserved, 4, 'Reserved quantity capped at required 4');
    strict_1.default.equal(rowAfter.qty_missing, 0, 'No balance missing since 6 were logged for 4 needed');
    strict_1.default.equal(rowAfter.status, 'loaded', 'Status must transition to loaded');
    // Verify it is no longer returned in pending list for Board Needed page
    const afterPending = await getPendingShopFloorProcesses({ status: 'pending' });
    strict_1.default.ok(!afterPending.some((p) => p.id === key), 'Process must disappear from pending list on boards needed page');
});
(0, node_test_1.default)('S03902 regression: combines 2 Job Summaries (291 + 294) and prevents Backer 3mm from inflating to 148 (16 + 41 + 91)', () => {
    // 1. Grooving 3mm must NEVER be classified as a physical board
    strict_1.default.equal((0, boardProductClassifier_1.isBoardProductName)('Grooving 3mm'), false);
    strict_1.default.equal((0, boardProductClassifier_1.isBoardProductName)('Backer White MDF 3mm'), true);
    // 2. Compare and combine the 2 Job Summaries from S03902 (MILLICENT)
    const summary291 = {
        items: [{ color: 'Cherry', thickness_mm: 1, length_mm: 341881, roll_length_mm: 15000 }],
        sectionFound: true,
        sectionText: '',
        rawText: 'Job Summary - 291\nClient Name : MILLICENT',
        logs: [],
        clientName: 'MILLICENT',
        optimizedSheets: 54,
        totalPanels: 320,
        sheetMaterials: [
            { name: 'Backer White MDF 3mm', thickness_mm: 3, sheets: 16, panels: 34, length_mm: 2440, width_mm: 1220 },
            { name: 'Cherry Particle 18mm', thickness_mm: 18, sheets: 38, panels: 286, length_mm: 2440, width_mm: 1220 },
        ],
    };
    const summary294 = {
        items: [{ color: 'Cherry', thickness_mm: 1, length_mm: 48080, roll_length_mm: 15000 }],
        sectionFound: true,
        sectionText: '',
        rawText: 'Job Summary - 294\nClient Name : MILLICENT',
        logs: [],
        clientName: 'MILLICENT',
        optimizedSheets: 3,
        totalPanels: 16,
        sheetMaterials: [
            { name: 'Cherry Particle 18mm', thickness_mm: 18, sheets: 3, panels: 16, length_mm: 2440, width_mm: 1220 },
        ],
    };
    const soLines = [
        { productName: 'Optimised Panels', quantity: 320 },
        { productName: 'Cutting Backer White Mdf 3mm', quantity: 16 },
        { productName: 'Cutting Cherry Particle 18mm', quantity: 41 },
        { productName: 'Edge Banding Service Cherry', quantity: 475 },
        { productName: 'Grooving 3mm', quantity: 91 },
    ];
    const combinedRes = (0, multiJobSummaryCombiner_1.compareAndCombineJobSummaries)([
        { attachmentId: 16440, attachmentName: 'Job Summary2f85c2db.pdf', parsed: summary294 },
        { attachmentId: 16414, attachmentName: 'Job Summaryc5bde16e.pdf', parsed: summary291 },
    ], soLines);
    strict_1.default.equal(combinedRes.mode, 'combined_sum');
    const combinedSheets = combinedRes.combined.sheetMaterials || [];
    const backerMat = combinedSheets.find((m) => m.name.includes('Backer'));
    const cherryMat = combinedSheets.find((m) => m.name.includes('Cherry'));
    strict_1.default.ok(backerMat);
    strict_1.default.equal(backerMat.sheets, 16);
    strict_1.default.ok(cherryMat);
    strict_1.default.equal(cherryMat.sheets, 41, '38 + 3 sheets of Cherry Particle 18mm must sum to 41');
    strict_1.default.equal(combinedRes.combined.items[0]?.length_mm, 389961, '341881 + 48080 edging length must sum');
    // 3. Even if only summary294 (no Backer 3mm) was inspected, Backer 3mm MO must NOT match Cherry 18mm,
    //    must NOT sum unrelated SO lines (16 + 41 + 91 = 148), and must NOT fall back to optimizedSheets (3)!
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.doesLineMatchMoBoardMaterial)({
        lineProductName: 'Cutting Backer White Mdf 3mm',
        moProductName: 'Cutting Backer White Mdf 3mm',
        componentNames: ['Backer White MDF 3mm'],
        matchedMaterial: null,
    }), true);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.doesLineMatchMoBoardMaterial)({
        lineProductName: 'Cutting Cherry Particle 18mm',
        moProductName: 'Cutting Backer White Mdf 3mm',
        componentNames: ['Backer White MDF 3mm'],
        matchedMaterial: null,
    }), false);
    strict_1.default.equal((0, workOrderQuantityReconciliationService_1.doesLineMatchMoBoardMaterial)({
        lineProductName: 'Grooving 3mm',
        moProductName: 'Cutting Backer White Mdf 3mm',
        componentNames: ['Backer White MDF 3mm'],
        matchedMaterial: null,
    }), false);
    // When Job Summary had other sheetMaterials (Cherry 18mm = 3) and none matched Backer 3mm,
    // determineTargetCuttingQuantity without SO/PO match must return null (NOT 3 from optimizedSheets!)
    const unmatchedTarget = (0, workOrderQuantityReconciliationService_1.determineTargetCuttingQuantity)({
        matchedMaterial: null,
        parsedJobSummary: summary294,
        approvedPoQuantity: null,
        soBoardQuantity: null,
    });
    strict_1.default.equal(unmatchedTarget, null);
});
(0, node_test_1.default)('S04023 regression: never double-counts SO board line + cutting service line (20 + 20 = 40) and never overwrites MO before Job Summary exists', async () => {
    const soLines = [
        { id: 25660, name: 'BOARDS', product_id: false, product_uom_qty: 0, display_type: 'line_section' },
        { id: 25663, name: 'Royal teak particle 18mm', product_id: [152, 'Royal teak particle 18mm'], product_uom_qty: 20, display_type: false },
        { id: 25664, name: 'Cutting Royal teak particle 18mm', product_id: [619, 'Cutting Royal teak particle 18mm'], product_uom_qty: 20, display_type: false },
        { id: 25665, name: 'Edge Banding Service Royal Teak', product_id: [128, 'Edge Banding Service Royal Teak'], product_uom_qty: 200, display_type: false },
    ];
    // 1. computeSoBoardQuantityForMo MUST return 20, NOT 40!
    const soQty = (0, workOrderQuantityReconciliationService_1.computeSoBoardQuantityForMo)(soLines, {
        moProductName: 'Cutting Royal teak particle 18mm',
        componentNames: ['Royal teak particle 18mm'],
        matchedMaterial: null,
    });
    strict_1.default.equal(soQty, 20, 'Board line (20) + Cutting line (20) on same SO must NOT be summed into 40');
    // 2. When NO Job Summary and NO approved PO exist yet, determineTargetCuttingQuantity MUST return null (do NOT overwrite MO)
    const targetWithoutJobSummary = (0, workOrderQuantityReconciliationService_1.determineTargetCuttingQuantity)({
        matchedMaterial: null,
        parsedJobSummary: null,
        approvedPoQuantity: null,
        soBoardQuantity: soQty,
    });
    strict_1.default.equal(targetWithoutJobSummary, null, 'Must not overwrite MO using SO lines when no Job Summary or PO exists');
    // 3. Full reconcileWorkOrderQuantitiesForMo call when SO unlocked/edited to 20 BEFORE Job Summary upload:
    //    MUST NOT double MO from 20 -> 40 and MUST NOT post a false "reconciled with Job Summary" chatter note!
    const writtenMoQtys = [];
    const chatterMessages = [];
    const mockClient = {
        searchReadRecords: async (model) => {
            if (model === 'mrp.production') {
                return [{
                        id: 7404,
                        name: 'WH/MO/06715',
                        product_id: [619, 'Cutting Royal teak particle 18mm'],
                        product_qty: 20,
                        qty_producing: 0,
                        qty_produced: 0,
                        state: 'confirmed',
                        origin: 'S04023',
                        company_id: [1, 'URBAN VIBE INTERIOR DESIGN COMPANY LTD'],
                    }];
            }
            if (model === 'stock.move') {
                return [{ id: 1, product_id: [152, 'Royal teak particle 18mm'], product_uom_qty: 20, state: 'confirmed' }];
            }
            if (model === 'mrp.workorder') {
                return [{ id: 1, name: 'Table Saw Cutting', qty_production: 20, qty_producing: 0, state: 'ready' }];
            }
            if (model === 'sale.order')
                return [{ id: 4209, name: 'S04023' }];
            if (model === 'sale.order.line')
                return soLines;
            if (model === 'purchase.order')
                return [];
            return [];
        },
        getAttachments: async () => [], // No Job Summary PDF uploaded yet!
        writeRecord: async (model, _ids, vals) => {
            if (model === 'mrp.production' && typeof vals.product_qty === 'number') {
                writtenMoQtys.push(vals.product_qty);
            }
            return true;
        },
        callRecordMethod: async () => true,
        postModelChatterMessage: async (_model, _id, body) => {
            chatterMessages.push(body);
            return 1;
        },
    };
    const res = await (0, workOrderQuantityReconciliationService_1.reconcileWorkOrderQuantitiesForMo)(mockClient, 7404, {
        soId: 4209,
        soName: 'S04023',
        preloadedSoLines: soLines,
    });
    strict_1.default.ok(res);
    strict_1.default.equal(res.actionTaken, 'no_matching_material');
    strict_1.default.equal(res.updatedQty, 20);
    strict_1.default.deepEqual(writtenMoQtys, [], 'MO quantity must NOT be overwritten to 40');
    strict_1.default.deepEqual(chatterMessages, [], 'No false "reconciled with Job Summary" chatter note may be posted');
});
(0, node_test_1.default)('detectDuplicateActiveCuttingMosForSaleOrder catches doubled MOs when cancelled/unlocked SO is reconfirmed without cancelling old MOs', () => {
    const mos = [
        {
            id: 7001,
            name: 'WH/MO/07001',
            product_id: [625, 'Cutting White Particle 18mm'],
            product_qty: 10,
            qty_producing: 0,
            qty_produced: 0,
            state: 'confirmed',
            origin: 'S04050',
            company_id: [1, 'URBAN VIBE'],
        },
        {
            id: 7025,
            name: 'WH/MO/07025',
            product_id: [625, 'Cutting White Particle 18mm'],
            product_qty: 10,
            qty_producing: 0,
            qty_produced: 0,
            state: 'progress',
            origin: 'S04050',
            company_id: [1, 'URBAN VIBE'],
        },
        {
            id: 7026,
            name: 'WH/MO/07026',
            product_id: [597, 'Cutting Backer White Mdf 3mm'],
            product_qty: 4,
            qty_producing: 0,
            qty_produced: 0,
            state: 'confirmed',
            origin: 'S04050',
            company_id: [1, 'URBAN VIBE'],
        },
    ];
    const rawMovesByMoId = new Map([
        [7001, [{ id: 1, product_id: [37, 'White Particle 18mm'], product_uom_qty: 10, state: 'confirmed' }]],
        [7025, [{ id: 2, product_id: [37, 'White Particle 18mm'], product_uom_qty: 10, state: 'assigned' }]],
        [7026, [{ id: 3, product_id: [294, 'Backer White MDF 3mm'], product_uom_qty: 4, state: 'confirmed' }]],
    ]);
    const groups = (0, workOrderQuantityReconciliationService_1.detectDuplicateActiveCuttingMosForSaleOrder)(mos, rawMovesByMoId);
    strict_1.default.equal(groups.length, 1);
    strict_1.default.equal(groups[0].primaryMo.name, 'WH/MO/07025', 'In-progress MO must be kept as primary');
    strict_1.default.deepEqual(groups[0].duplicateMos.map((m) => m.name), ['WH/MO/07001']);
    strict_1.default.equal(groups[0].combinedQty, 20);
});
