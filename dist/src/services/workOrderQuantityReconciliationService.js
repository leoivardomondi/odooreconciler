"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractThicknessMm = void 0;
exports.isCuttingProductOrWorkOrder = isCuttingProductOrWorkOrder;
exports.findMatchingSheetMaterial = findMatchingSheetMaterial;
exports.doesLineMatchMoBoardMaterial = doesLineMatchMoBoardMaterial;
exports.computeSoBoardQuantityForMo = computeSoBoardQuantityForMo;
exports.determineTargetCuttingQuantity = determineTargetCuttingQuantity;
exports.reconcileWorkOrderQuantitiesForMo = reconcileWorkOrderQuantitiesForMo;
exports.detectDuplicateActiveCuttingMosForSaleOrder = detectDuplicateActiveCuttingMosForSaleOrder;
exports.reconcileWorkOrderQuantitiesForSaleOrder = reconcileWorkOrderQuantitiesForSaleOrder;
exports.reconcileWorkOrderQuantitiesForPurchaseOrder = reconcileWorkOrderQuantitiesForPurchaseOrder;
const repositories_1 = require("../models/repositories");
const db_1 = require("../models/db");
const shopFloor_1 = require("../routes/shopFloor");
const shopFloorPendingSyncService_1 = require("./shopFloorPendingSyncService");
const boardProductClassifier_1 = require("./boardProductClassifier");
Object.defineProperty(exports, "extractThicknessMm", { enumerable: true, get: function () { return boardProductClassifier_1.extractThicknessMm; } });
const logService_1 = require("./logService");
const odooClient_1 = require("./odooClient");
const helpers_1 = require("../utils/helpers");
const multiJobSummaryCombiner_1 = require("./multiJobSummaryCombiner");
function relationLabel(value) {
    return Array.isArray(value) ? String(value[1]) : '';
}
function relationId(value) {
    return Array.isArray(value) ? Number(value[0]) : null;
}
/**
 * Checks if a product or work order operation relates to cutting boards/panels.
 * Handles patterns such as:
 * - "Cutting White Mdf 18mm 6 panels"
 * - "Cutting White MDF 18mm"
 * - "Cutting - White MDF 18mm"
 * - "Table Saw Cutting", "Panel Saw", "Sawing"
 */
function isCuttingProductOrWorkOrder(productName, workOrderName) {
    const p = String(productName || '').toLowerCase().trim();
    const w = String(workOrderName || '').toLowerCase().trim();
    if (/^cutting\b/i.test(p) || /\bcutting\b/i.test(p) || /^cut\b/i.test(p)) {
        return true;
    }
    if (w &&
        (/cutting/i.test(w) ||
            /table\s*saw/i.test(w) ||
            /panel\s*saw/i.test(w) ||
            /sawing/i.test(w))) {
        return true;
    }
    return false;
}
function cleanMoColor(color) {
    return String(color || '')
        .replace(/\b(CUTTING|CUT|SAWING|SAW|PANEL|PANELS|OPERATION|JOB|AREA|SERVICE|WORK|ORDER|GENERIC|PROCESS|PRODUCTION|MANUFACTURING|EXTRACTION)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
}
/**
 * Matches a Manufacturing Order's product or component boards against
 * the sheet materials parsed from the Job Summary PDF.
 *
 * Employs strict thickness tolerance (carcass 16-18mm compatible, others incompatible),
 * hard color conflict penalties, existing quantity alignment bonus, and material exclusion
 * to prevent multiple MOs claiming the same material.
 */
function findMatchingSheetMaterial(input) {
    const sheetMaterials = input.sheetMaterials || [];
    if (sheetMaterials.length === 0)
        return null;
    const moProductName = String(input.moProductName || '').trim();
    const moThickness = (0, boardProductClassifier_1.extractThicknessMm)(moProductName);
    const moAttr = (0, boardProductClassifier_1.extractBoardAttributes)(moProductName);
    const moColor = cleanMoColor(moAttr.colorFamily);
    const componentNames = (input.componentNames || []).map((c) => String(c).trim());
    const compAttrs = componentNames.map((c) => ({
        name: c,
        thickness: (0, boardProductClassifier_1.extractThicknessMm)(c),
        attr: (0, boardProductClassifier_1.extractBoardAttributes)(c),
        color: cleanMoColor((0, boardProductClassifier_1.extractBoardAttributes)(c).colorFamily),
    }));
    // Resolve target thickness from MO product or board components
    const targetThickness = moThickness ??
        compAttrs.find((ca) => ca.thickness !== null && (0, boardProductClassifier_1.isBoardProductName)(ca.name))?.thickness ??
        null;
    // Single sheet material in Job Summary directly maps to the cutting MO if thickness is compatible
    if (sheetMaterials.length === 1) {
        const singleMat = sheetMaterials[0];
        const singleThickness = (0, boardProductClassifier_1.extractThicknessMm)(singleMat.name) ?? singleMat.thickness_mm;
        if (singleThickness !== null && targetThickness !== null && Math.abs(singleThickness - targetThickness) > 2.1) {
            return null;
        }
        return {
            material: singleMat,
            matchScore: 100,
            reason: 'Single sheet material in Job Summary',
        };
    }
    let bestMatch = null;
    for (const mat of sheetMaterials) {
        let score = 0;
        const reasons = [];
        const matThickness = (0, boardProductClassifier_1.extractThicknessMm)(mat.name) ?? mat.thickness_mm;
        const matAttr = (0, boardProductClassifier_1.extractBoardAttributes)(mat.name);
        const matColor = cleanMoColor(matAttr.colorFamily);
        // 1. Thickness comparison (dominant physical constraint)
        if (targetThickness !== null && matThickness !== null) {
            const diff = Math.abs(targetThickness - matThickness);
            if (diff <= 0.1) {
                score += 45;
                reasons.push(`Thickness match (${matThickness}mm)`);
            }
            else if (diff <= 2.1) {
                // Carcass board tolerance: 16mm vs 18mm
                score += 20;
                reasons.push(`Thickness compatible (${matThickness}mm vs ${targetThickness}mm)`);
            }
            else {
                // Major thickness conflict (e.g. 6mm vs 18mm, 9mm vs 18mm)
                score -= 100;
                reasons.push(`Thickness conflict (${matThickness}mm vs ${targetThickness}mm)`);
            }
        }
        // 2. Color comparison
        if (moColor && matColor) {
            if ((0, boardProductClassifier_1.areSameColorFamily)(moColor, matColor)) {
                score += 40;
                reasons.push(`Color match (${matColor})`);
            }
            else {
                // Explicit color conflict (e.g. White vs Dark Grey or Cappuccino)
                score -= 100;
                reasons.push(`Color conflict (${moColor} vs ${matColor})`);
            }
        }
        else if (!moColor && matColor) {
            // Check if any component specifies color
            const matchingCompColor = compAttrs.find((ca) => ca.color && (0, boardProductClassifier_1.areSameColorFamily)(ca.color, matColor));
            if (matchingCompColor) {
                score += 35;
                reasons.push(`Component color match (${matColor})`);
            }
        }
        // 3. Substrate comparison
        const moSub = moAttr.substrate;
        const matSub = matAttr.substrate;
        if (moSub !== 'other' && matSub !== 'other') {
            if (moSub === matSub) {
                score += 30;
                reasons.push(`Substrate match (${matSub})`);
            }
            else if ((moSub === 'mdf' && matSub === 'hardboard') ||
                (moSub === 'hardboard' && matSub === 'mdf')) {
                score += 15;
                reasons.push(`Substrate compatible (${moSub}/${matSub})`);
            }
            else if (moSub === 'block_board' || matSub === 'block_board') {
                score -= 100;
                reasons.push(`Incompatible block board substrate (${moSub} vs ${matSub})`);
            }
            else {
                score -= 25;
                reasons.push(`Substrate mismatch (${moSub} vs ${matSub})`);
            }
        }
        // 4. Raw material component keyword match
        const matWords = mat.name
            .toLowerCase()
            .split(/[\s_\-/]+/)
            .filter((w) => w.length > 2 && !['has', 'grain', 'sheet', 'panels', 'ply', 'mdf'].includes(w));
        for (const ca of compAttrs) {
            if ((0, boardProductClassifier_1.isBoardProductName)(ca.name)) {
                const compWordsMatch = matWords.filter((w) => ca.name.toLowerCase().includes(w)).length;
                if (compWordsMatch > 0) {
                    score += compWordsMatch * 20;
                    reasons.push(`Component keyword match (${compWordsMatch} words)`);
                }
            }
        }
        // 5. MO product name keyword match
        const moWordsMatch = matWords.filter((w) => moProductName.toLowerCase().includes(w)).length;
        if (moWordsMatch > 0) {
            score += moWordsMatch * 15;
            reasons.push(`MO product keyword match (${moWordsMatch} words)`);
        }
        // 6. Existing Quantity Alignment Bonus
        if (input.currentMoQty != null && input.currentMoQty > 0) {
            if (mat.sheets === input.currentMoQty) {
                score += 35;
                reasons.push(`Quantity exact match (${mat.sheets} sheets)`);
            }
            else if (mat.panels === input.currentMoQty) {
                score += 25;
                reasons.push(`Panel count exact match (${mat.panels} panels)`);
            }
        }
        // 7. Excluded / already claimed material penalty
        if (input.excludedMaterialNames && input.excludedMaterialNames.includes(mat.name)) {
            score -= 60;
            reasons.push('Already claimed by another MO');
        }
        if (score > (bestMatch?.matchScore ?? 0)) {
            bestMatch = {
                material: mat,
                matchScore: score,
                reason: reasons.join(', ') || 'Best keyword overlap',
            };
        }
    }
    return bestMatch && bestMatch.matchScore > 0 ? bestMatch : null;
}
/**
 * Checks whether a Sales Order line or Purchase Order line matches the specific board material
 * of a cutting Manufacturing Order (or its matched Job Summary material).
 * Prevents summing unrelated boards (e.g. Backer 3mm + Cherry 18mm + Grooving 3mm = 148).
 */
function doesLineMatchMoBoardMaterial(input) {
    const lineRaw = String(input.lineProductName || '').trim();
    if (!lineRaw)
        return false;
    if (/example\s+board/i.test(lineRaw) || /optimis?ed\s+panels?/i.test(lineRaw) || /\bgroov(?:ing|e)\b/i.test(lineRaw)) {
        return false;
    }
    if (!(0, boardProductClassifier_1.isBoardProductName)(lineRaw) && !/^cutting\b/i.test(lineRaw)) {
        return false;
    }
    const lineNorm = (0, boardProductClassifier_1.normalizeBoardProductName)(lineRaw);
    const lineThick = (0, boardProductClassifier_1.extractThicknessMm)(lineRaw);
    const lineAttr = (0, boardProductClassifier_1.extractBoardAttributes)(lineRaw);
    const lineColor = cleanMoColor(lineAttr.colorFamily);
    if (input.matchedMaterial) {
        const matNorm = (0, boardProductClassifier_1.normalizeBoardProductName)(input.matchedMaterial.name);
        if (lineNorm.includes(matNorm) || matNorm.includes(lineNorm)) {
            return true;
        }
        const matThick = (0, boardProductClassifier_1.extractThicknessMm)(input.matchedMaterial.name) ?? input.matchedMaterial.thickness_mm;
        if (lineThick !== null && matThick !== null && Math.abs(lineThick - matThick) > 2.1) {
            return false;
        }
        const matColor = cleanMoColor((0, boardProductClassifier_1.extractBoardAttributes)(input.matchedMaterial.name).colorFamily);
        if (lineColor && matColor) {
            return (0, boardProductClassifier_1.areSameColorFamily)(lineColor, matColor);
        }
    }
    // Compare against MO product name and board components
    const references = [
        String(input.moProductName || '').trim(),
        ...(input.componentNames || []).filter((c) => (0, boardProductClassifier_1.isBoardProductName)(c)),
    ].filter(Boolean);
    for (const ref of references) {
        const refNorm = (0, boardProductClassifier_1.normalizeBoardProductName)(ref);
        if (refNorm && (lineNorm === refNorm || lineNorm.includes(refNorm) || refNorm.includes(lineNorm))) {
            return true;
        }
        const refThick = (0, boardProductClassifier_1.extractThicknessMm)(ref);
        if (lineThick !== null && refThick !== null && Math.abs(lineThick - refThick) > 2.1) {
            continue;
        }
        const refColor = cleanMoColor((0, boardProductClassifier_1.extractBoardAttributes)(ref).colorFamily);
        if (lineColor && refColor && (0, boardProductClassifier_1.areSameColorFamily)(lineColor, refColor)) {
            return true;
        }
    }
    return false;
}
const activeMoReconciliationIds = new Set();
/**
 * Computes the material-specific Sales Order board quantity for an MO WITHOUT double-counting
 * when the Sales Order has BOTH a physical board line (e.g. "Royal teak particle 18mm" qty 20)
 * AND its corresponding cutting service line (e.g. "Cutting Royal teak particle 18mm" qty 20).
 */
function computeSoBoardQuantityForMo(soLines, options) {
    const productSoLines = (soLines || []).filter((l) => !l.display_type);
    const specificLines = productSoLines.filter((l) => {
        const prodName = relationLabel(l.product_id) || l.name || '';
        return doesLineMatchMoBoardMaterial({
            lineProductName: prodName,
            moProductName: options.moProductName,
            componentNames: options.componentNames,
            matchedMaterial: options.matchedMaterial,
        });
    });
    if (specificLines.length === 0)
        return null;
    const cuttingLines = specificLines.filter((l) => {
        const prodName = relationLabel(l.product_id) || l.name || '';
        return /^cutting\b/i.test(prodName.trim()) || isCuttingProductOrWorkOrder(prodName);
    });
    const physicalBoardLines = specificLines.filter((l) => !cuttingLines.includes(l));
    // Never sum physical board lines + cutting service lines together (20 + 20 = 40 bug on S04023):
    // prefer the cutting service line(s) when present, otherwise sum the physical board line(s).
    const linesToSum = cuttingLines.length > 0 ? cuttingLines : physicalBoardLines;
    const total = linesToSum.reduce((sum, l) => sum + (Number(l.product_uom_qty) || 0), 0);
    return total > 0 ? total : null;
}
/**
 * Determines the target quantity to process from the matched Job Summary material
 * or approved Purchase Order (accounting for offcut allowances via Sales Order / PO).
 *
 * IMPORTANT: Never uses `soBoardQuantity` alone when neither a Job Summary nor an approved PO
 * matched this MO — otherwise unlocking/editing an SO before uploading a Job Summary would
 * overwrite the MO and falsely post "reconciled with Job Summary".
 */
function determineTargetCuttingQuantity(input) {
    const { matchedMaterial, parsedJobSummary, approvedPoQuantity, soBoardQuantity } = input;
    const matSheets = matchedMaterial && typeof matchedMaterial.sheets === 'number' && matchedMaterial.sheets > 0
        ? matchedMaterial.sheets
        : null;
    // 1. Offcut Rule: If approved PO or Sales Order quoted exactly matSheets - 1
    // (e.g. Job Summary has 4 sheets, but Sales Order / PO has 3 because the final layout
    // page has 1-2 small panels acquired from workshop offcuts without charging the customer),
    // honor the 3 full boards to prevent over-consuming raw boards or generating false shortages.
    if (matSheets && matSheets >= 2) {
        if (typeof approvedPoQuantity === 'number' && approvedPoQuantity === matSheets - 1) {
            return approvedPoQuantity;
        }
        if (typeof soBoardQuantity === 'number' && soBoardQuantity === matSheets - 1) {
            return soBoardQuantity;
        }
    }
    // 2. Primary from matched sheet material sheets count
    if (matchedMaterial) {
        if (typeof matchedMaterial.sheets === 'number' && matchedMaterial.sheets > 0) {
            return matchedMaterial.sheets;
        }
        if (typeof matchedMaterial.panels === 'number' && matchedMaterial.panels > 0) {
            return matchedMaterial.panels;
        }
    }
    // 3. Material-specific Approved PO quantity if available
    if (typeof approvedPoQuantity === 'number' && approvedPoQuantity > 0) {
        return approvedPoQuantity;
    }
    // 4 & 5. Fallback to optimizedSheets / totalPanels ONLY when the Job Summary had NO
    // sheetMaterials breakdown at all. If sheetMaterials existed (>0) and none matched this MO,
    // optimizedSheets/totalPanels belong to OTHER board materials and must never overwrite this MO!
    const hasUnmatchedSheetMaterials = !matchedMaterial &&
        Array.isArray(parsedJobSummary?.sheetMaterials) &&
        parsedJobSummary.sheetMaterials.length > 0;
    if (!hasUnmatchedSheetMaterials) {
        if (parsedJobSummary &&
            typeof parsedJobSummary.optimizedSheets === 'number' &&
            parsedJobSummary.optimizedSheets > 0) {
            return parsedJobSummary.optimizedSheets;
        }
        if (parsedJobSummary &&
            typeof parsedJobSummary.totalPanels === 'number' &&
            parsedJobSummary.totalPanels > 0) {
            return parsedJobSummary.totalPanels;
        }
    }
    return null;
}
/**
 * Reconciles cutting work order and MO quantities for a specific Manufacturing Order
 * against the Job Summary and approved PO requirements.
 */
async function reconcileWorkOrderQuantitiesForMo(client, moId, options) {
    if (activeMoReconciliationIds.has(moId)) {
        return null;
    }
    activeMoReconciliationIds.add(moId);
    try {
        return await reconcileWorkOrderQuantitiesForMoInner(client, moId, options);
    }
    finally {
        activeMoReconciliationIds.delete(moId);
    }
}
async function reconcileWorkOrderQuantitiesForMoInner(client, moId, options) {
    let mo = options?.preloadedMo;
    if (!mo) {
        const mos = await client.searchReadRecords('mrp.production', {
            domain: [['id', '=', moId]],
            fields: [
                'id',
                'name',
                'product_id',
                'product_qty',
                'qty_producing',
                'qty_produced',
                'state',
                'origin',
                'company_id',
            ],
            limit: 1,
        });
        mo = mos[0];
    }
    if (!mo)
        return null;
    const moProductName = relationLabel(mo.product_id);
    const companyId = relationId(mo.company_id);
    // Exclude URBAN VIBE 2 or invalid prefix
    if (companyId === 3 || String(mo.name).startsWith('VA/')) {
        return {
            moId: mo.id,
            moName: mo.name,
            moProductName,
            soId: null,
            soName: null,
            previousQty: mo.product_qty,
            updatedQty: mo.product_qty,
            workordersUpdated: 0,
            componentsUpdated: 0,
            matchedMaterial: '',
            actionTaken: 'skipped_excluded_company',
            reason: 'MO belongs to excluded company URBAN VIBE 2.',
        };
    }
    // Never modify done or cancelled MOs
    if (['done', 'cancel'].includes(mo.state)) {
        return {
            moId: mo.id,
            moName: mo.name,
            moProductName,
            soId: null,
            soName: null,
            previousQty: mo.product_qty,
            updatedQty: mo.product_qty,
            workordersUpdated: 0,
            componentsUpdated: 0,
            matchedMaterial: '',
            actionTaken: 'skipped_closed_order',
            reason: `MO is in "${mo.state}" state (already closed or cancelled).`,
        };
    }
    // Load raw material components for this MO (reusing bulk-fetched moves when available)
    const rawMoves = options?.preloadedRawMoves ??
        (await client.searchReadRecords('stock.move', {
            domain: [['raw_material_production_id', '=', mo.id]],
            fields: ['id', 'product_id', 'product_uom_qty', 'state'],
            limit: 100,
        }));
    const componentNames = rawMoves.map((m) => relationLabel(m.product_id));
    const hasBoardComponent = componentNames.some((c) => (0, boardProductClassifier_1.isBoardProductName)(c));
    // Load open work orders for this MO (reusing bulk-fetched work orders when available)
    const workorders = options?.preloadedWorkorders ??
        (await client.searchReadRecords('mrp.workorder', {
            domain: [
                ['production_id', '=', mo.id],
                ['state', 'not in', ['done', 'cancel']],
            ],
            fields: ['id', 'name', 'qty_production', 'qty_producing', 'state'],
            limit: 50,
        }));
    const isCutting = isCuttingProductOrWorkOrder(moProductName) ||
        workorders.some((wo) => isCuttingProductOrWorkOrder(undefined, wo.name)) ||
        hasBoardComponent;
    if (!isCutting) {
        return {
            moId: mo.id,
            moName: mo.name,
            moProductName,
            soId: null,
            soName: null,
            previousQty: mo.product_qty,
            updatedQty: mo.product_qty,
            workordersUpdated: 0,
            componentsUpdated: 0,
            matchedMaterial: '',
            actionTaken: 'no_cutting_product',
            reason: `Product "${moProductName}" and operations are not cutting-related.`,
        };
    }
    // Resolve Sales Order origin
    const originStr = String(mo.origin || '').trim();
    const soNameCandidate = options?.soName || (0, helpers_1.extractSoNameFromOrigin)(originStr);
    let soId = options?.soId || null;
    let soName = soNameCandidate;
    if (!soId && soNameCandidate) {
        const saleOrders = await client.searchReadRecords('sale.order', {
            domain: [['name', '=', soNameCandidate]],
            fields: ['id', 'name'],
            limit: 1,
        });
        if (saleOrders[0]) {
            soId = saleOrders[0].id;
            soName = saleOrders[0].name;
        }
    }
    // Obtain Job Summary (comparing & combining multiple Job Summary PDFs if >1 are attached)
    let parsed = options?.parsedJobSummary || null;
    if (!parsed && soId) {
        try {
            const combinedResult = await (0, multiJobSummaryCombiner_1.resolveCombinedJobSummaryFromOdooAttachments)(client, soId, helpers_1.DEFAULT_PARSER_CONFIG);
            if (combinedResult?.combined) {
                parsed = combinedResult.combined;
            }
        }
        catch {
            // Fall back to local extraction history below
        }
    }
    if (!parsed && soId) {
        const latestExtracted = await (0, repositories_1.getLatestExtractedResultByOrderId)(soId);
        if (latestExtracted?.resultJson) {
            parsed = latestExtracted.resultJson;
        }
    }
    // Find matching sheet material from Job Summary first so PO and SO line checks can filter by material
    const matchResult = findMatchingSheetMaterial({
        moProductName,
        componentNames,
        sheetMaterials: parsed?.sheetMaterials || [],
        currentMoQty: mo.product_qty,
        excludedMaterialNames: options?.excludedMaterialNames,
    });
    // Check if there is an approved Purchase Order linked to this SO/MO for THIS board material
    let approvedPoQty = null;
    try {
        let poLines = [];
        if (options?.preloadedPoLines) {
            poLines = options.preloadedPoLines;
        }
        else {
            const originFilter = soName || originStr;
            if (originFilter) {
                const pos = await client.searchReadRecords('purchase.order', {
                    domain: [
                        ['origin', 'ilike', originFilter],
                        ['state', 'in', ['purchase', 'done']], // Only confirmed/approved POs
                    ],
                    fields: ['id', 'name', 'state'],
                    limit: 5,
                });
                if (pos.length > 0) {
                    const poIds = pos.map((p) => p.id);
                    poLines = await client.searchReadRecords('purchase.order.line', {
                        domain: [['order_id', 'in', poIds]],
                        fields: ['id', 'product_id', 'product_qty'],
                        limit: 100,
                    });
                }
            }
        }
        if (poLines.length > 0) {
            // Sum only PO lines that match THIS MO's specific board material
            const matchingPoLines = poLines.filter((l) => {
                const prodName = relationLabel(l.product_id);
                return ((0, boardProductClassifier_1.isBoardProductName)(prodName) &&
                    doesLineMatchMoBoardMaterial({
                        lineProductName: prodName,
                        moProductName,
                        componentNames,
                        matchedMaterial: matchResult?.material,
                    }));
            });
            if (matchingPoLines.length > 0) {
                approvedPoQty = matchingPoLines.reduce((sum, l) => sum + (Number(l.product_qty) || 0), 0);
            }
        }
    }
    catch {
        // Non-blocking PO check
    }
    // Check if Sales Order has board/cutting lines for THIS specific material (offcut rule support)
    let soBoardQty = null;
    if (soId) {
        try {
            const soLines = options?.preloadedSoLines ??
                (await client.searchReadRecords('sale.order.line', {
                    domain: [['order_id', '=', soId]],
                    fields: ['id', 'name', 'product_id', 'product_uom_qty', 'display_type'],
                    limit: 100,
                }));
            soBoardQty = computeSoBoardQuantityForMo(soLines, {
                moProductName,
                componentNames,
                matchedMaterial: matchResult?.material,
            });
        }
        catch {
            // Non-blocking SO line lookup
        }
    }
    const targetQty = determineTargetCuttingQuantity({
        matchedMaterial: matchResult?.material,
        parsedJobSummary: parsed,
        approvedPoQuantity: approvedPoQty,
        soBoardQuantity: soBoardQty,
    });
    if (!targetQty || targetQty <= 0) {
        // If no Job Summary or PO determined a target, but user manually set mo.product_qty in Odoo:
        // Align open cutting work orders and 1:1 board component moves to match mo.product_qty
        if (mo.product_qty && mo.product_qty > 0) {
            let workordersUpdated = 0;
            for (const wo of workorders) {
                if (Math.abs(Number(wo.qty_production || 0) - mo.product_qty) > 0.001) {
                    const woVals = { qty_production: mo.product_qty };
                    if (Number(wo.qty_producing || 0) > mo.product_qty) {
                        woVals.qty_producing = mo.product_qty;
                    }
                    try {
                        await client.writeRecord('mrp.workorder', [wo.id], woVals);
                        workordersUpdated++;
                    }
                    catch {
                        // Non-critical
                    }
                }
            }
            let componentsUpdated = 0;
            for (const move of rawMoves) {
                const prodName = relationLabel(move.product_id);
                if ((0, boardProductClassifier_1.isBoardProductName)(prodName) && Math.abs((move.product_uom_qty || 0) - mo.product_qty) > 0.001) {
                    try {
                        await client.writeRecord('stock.move', [move.id], { product_uom_qty: mo.product_qty });
                        componentsUpdated++;
                    }
                    catch {
                        // Non-critical
                    }
                }
            }
            // Reconcile local shop_floor_pending_processes for this MO so board intake requirements reflect the new target
            try {
                const existingProcesses = await (0, db_1.queryAll)('SELECT id, product_name, qty_needed, qty_reserved, qty_missing, status FROM shop_floor_pending_processes WHERE mo_id = ?', [mo.id]);
                for (const proc of existingProcesses) {
                    const prodName = proc.product_name || '';
                    if ((0, boardProductClassifier_1.isBoardProductName)(prodName)) {
                        const newQtyNeeded = mo.product_qty;
                        const curReserved = Number(proc.qty_reserved || 0);
                        const newQtyMissing = Math.max(0, newQtyNeeded - curReserved);
                        const newQtyReserved = Math.min(newQtyNeeded, curReserved);
                        const newStatus = newQtyMissing <= 0 ? 'loaded' : 'pending';
                        await (0, db_1.execute)(`UPDATE shop_floor_pending_processes
               SET qty_needed = ?, qty_reserved = ?, qty_missing = ?, status = ?,
                   loaded_at = CASE WHEN ? = 'loaded' AND (loaded_at IS NULL OR loaded_at = '') THEN CURRENT_TIMESTAMP ELSE loaded_at END,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`, [newQtyNeeded, newQtyReserved, newQtyMissing, newStatus, newStatus, proc.id]);
                    }
                }
                (0, repositories_1.invalidatePendingShopFloorProcessesCache)();
                shopFloor_1.shopFloorCache.clearPrefix('shop-floor-dashboard:');
                await (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:').catch(() => null);
            }
            catch {
                // Non-critical local update
            }
            if (workordersUpdated > 0 || componentsUpdated > 0) {
                await client.callRecordMethod('mrp.production', 'action_assign', [mo.id]).catch(() => null);
            }
        }
        return {
            moId: mo.id,
            moName: mo.name,
            moProductName,
            soId,
            soName,
            previousQty: mo.product_qty,
            updatedQty: mo.product_qty,
            workordersUpdated: 0,
            componentsUpdated: 0,
            matchedMaterial: matchResult?.material?.name || '',
            actionTaken: 'no_matching_material',
            reason: 'Could not determine target cutting quantity from Job Summary or PO.',
        };
    }
    const currentQty = Number(mo.product_qty || 0);
    // If already matching, skip update
    if (Math.abs(currentQty - targetQty) < 0.001) {
        return {
            moId: mo.id,
            moName: mo.name,
            moProductName,
            soId,
            soName,
            previousQty: currentQty,
            updatedQty: currentQty,
            workordersUpdated: 0,
            componentsUpdated: 0,
            matchedMaterial: matchResult?.material?.name || 'Board',
            actionTaken: 'already_matches',
            reason: `Quantity already matches target quantity (${targetQty}).`,
        };
    }
    // --- PERFORM RECONCILIATION UPDATES ---
    // 1. Update mrp.production product_qty
    const moVals = { product_qty: targetQty };
    if (Number(mo.qty_producing || 0) > targetQty) {
        moVals.qty_producing = targetQty;
    }
    await client.writeRecord('mrp.production', [mo.id], moVals);
    // 2. Update mrp.workorder qty_production
    let workordersUpdated = 0;
    for (const wo of workorders) {
        const woVals = { qty_production: targetQty };
        if (Number(wo.qty_producing || 0) > targetQty) {
            woVals.qty_producing = targetQty;
        }
        try {
            await client.writeRecord('mrp.workorder', [wo.id], woVals);
            workordersUpdated++;
        }
        catch {
            // Some Odoo builds compute qty_production dynamically from production_id.product_qty
        }
    }
    // 3. Update stock.move component requirements
    let componentsUpdated = 0;
    for (const move of rawMoves) {
        const prodName = relationLabel(move.product_id);
        if ((0, boardProductClassifier_1.isBoardProductName)(prodName) || (matchResult && prodName.toLowerCase().includes(matchResult.material.name.toLowerCase()))) {
            if (Math.abs((move.product_uom_qty || 0) - targetQty) > 0.001) {
                await client.writeRecord('stock.move', [move.id], { product_uom_qty: targetQty });
                componentsUpdated++;
            }
        }
    }
    // 4. Re-evaluate stock reservation so 100% stock availability is assigned immediately
    await client.callRecordMethod('mrp.production', 'action_assign', [mo.id]).catch(() => null);
    // 4b. Reconcile local shop_floor_pending_processes for this MO so board intake requirements reflect the new target
    try {
        const existingProcesses = await (0, db_1.queryAll)('SELECT id, product_name, qty_needed, qty_reserved, qty_missing, status FROM shop_floor_pending_processes WHERE mo_id = ?', [mo.id]);
        for (const proc of existingProcesses) {
            const prodName = proc.product_name || '';
            if ((0, boardProductClassifier_1.isBoardProductName)(prodName) ||
                (matchResult && prodName.toLowerCase().includes(matchResult.material.name.toLowerCase()))) {
                const newQtyNeeded = targetQty;
                const curReserved = Number(proc.qty_reserved || 0);
                const newQtyMissing = Math.max(0, newQtyNeeded - curReserved);
                const newQtyReserved = Math.min(newQtyNeeded, curReserved);
                const newStatus = newQtyMissing <= 0 ? 'loaded' : 'pending';
                await (0, db_1.execute)(`UPDATE shop_floor_pending_processes
           SET qty_needed = ?, qty_reserved = ?, qty_missing = ?, status = ?,
               loaded_at = CASE WHEN ? = 'loaded' AND (loaded_at IS NULL OR loaded_at = '') THEN CURRENT_TIMESTAMP ELSE loaded_at END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`, [newQtyNeeded, newQtyReserved, newQtyMissing, newStatus, newStatus, proc.id]);
            }
        }
        // Invalidate shop-floor RAM and shared snapshots
        try {
            (0, repositories_1.invalidatePendingShopFloorProcessesCache)();
            shopFloor_1.shopFloorCache.clearPrefix('shop-floor-dashboard:');
            await (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:').catch(() => null);
        }
        catch (_cacheErr) {
            // Non-fatal cache invalidation
        }
        // Trigger full background sync to ensure clean state (defer during active scheduler batch to avoid Odoo queue contention)
        if (!(0, odooClient_1.isSchedulerRunActive)()) {
            void (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(true).catch(() => null);
        }
    }
    catch (syncErr) {
        void (0, logService_1.logEvent)('warn', 'Failed to update shop_floor_pending_processes after cutting quantity reconciliation', {
            moId: mo.id,
            error: syncErr instanceof Error ? syncErr.message : String(syncErr),
        }).catch(() => null);
    }
    const reconciledFromJobSummary = Boolean(matchResult?.material || parsed);
    const sourceLabel = reconciledFromJobSummary ? 'Job Summary' : 'Approved Purchase Order';
    const matchedMaterialDesc = matchResult?.material
        ? (matchResult.material.name.toLowerCase().includes('mm')
            ? matchResult.material.name
            : `${matchResult.material.name}${matchResult.material.thickness_mm ? ` ${matchResult.material.thickness_mm}mm` : ''}`).trim()
        : (reconciledFromJobSummary ? 'Job Summary Board' : 'Approved PO Board');
    // 5. Post audit log notes on MO chatter
    const actorInfo = options?.actorName ? `\nUpdated by: ${options.actorName}` : '';
    const moChatterHtml = `<p>✂️ <strong>Work Order Cutting Quantity Reconciled with ${sourceLabel}</strong></p>` +
        `<p>Quantity to be processed on MO <strong>${mo.name}</strong> (${moProductName}) adjusted from <strong>${currentQty}</strong> to <strong>${targetQty}</strong> to match ${sourceLabel} requirements (${matchedMaterialDesc}: ${targetQty} sheets/panels).</p>` +
        `<p>Raw material component stock requirement updated to <strong>${targetQty}</strong> and re-reserved.</p>` +
        (actorInfo ? `<p><em>${actorInfo}</em></p>` : '');
    await client.postModelChatterMessage('mrp.production', mo.id, moChatterHtml, undefined, {
        skipSoSync: Boolean(soId),
        checkExisting: true,
        dedupeSnippet: `adjusted from ${currentQty} to ${targetQty}`,
    }).catch(() => null);
    // 6. Cross-alert note on Sales Order chatter
    if (soId) {
        const soChatterHtml = `<p>✂️ <strong>Work Order Cutting Quantity Adjusted:</strong> MO <strong>${mo.name}</strong> (${moProductName}) work order quantity modified from <strong>${currentQty}</strong> to <strong>${targetQty}</strong> to match ${sourceLabel} requirements.</p>`;
        await client.postModelChatterMessage('sale.order', soId, soChatterHtml, undefined, {
            skipSoSync: true,
            checkExisting: true,
            dedupeSnippet: `MO ${mo.name} (${moProductName}) work order quantity modified from ${currentQty} to ${targetQty}`,
        }).catch(() => null);
    }
    await (0, logService_1.logEvent)('info', 'Work order cutting quantity reconciled with Job Summary', {
        moId: mo.id,
        moName: mo.name,
        productName: moProductName,
        soId,
        soName,
        previousQty: currentQty,
        updatedQty: targetQty,
        workordersUpdated,
        componentsUpdated,
        matchedMaterial: matchedMaterialDesc,
    }).catch(() => null);
    return {
        moId: mo.id,
        moName: mo.name,
        moProductName,
        soId,
        soName,
        previousQty: currentQty,
        updatedQty: targetQty,
        workordersUpdated,
        componentsUpdated,
        matchedMaterial: matchedMaterialDesc,
        actionTaken: 'updated_quantities',
        reason: `Cutting quantity adjusted from ${currentQty} to ${targetQty} to match Job Summary (${matchedMaterialDesc}).`,
    };
}
/**
 * Detects duplicate active (non-done, non-cancel) cutting MOs on the SAME Sales Order
 * sharing the same cutting product / board component — which happens when an SO is
 * unlocked or cancelled and reconfirmed in Odoo without cancelling the original MOs.
 * Keeps 1 primary MO (preferring already-in-progress/to_close, then newest) and flags
 * the extra MO(s) so component requirements are not silently doubled.
 */
function detectDuplicateActiveCuttingMosForSaleOrder(candidateMos, rawMovesByMoId) {
    const byMaterialKey = new Map();
    for (const mo of candidateMos || []) {
        if (['done', 'cancel'].includes(String(mo.state || '').toLowerCase()))
            continue;
        const prodName = relationLabel(mo.product_id);
        const moves = rawMovesByMoId.get(mo.id) || [];
        const boardMove = moves.find((m) => (0, boardProductClassifier_1.isBoardProductName)(relationLabel(m.product_id)));
        const isCutting = isCuttingProductOrWorkOrder(prodName) || Boolean(boardMove);
        if (!isCutting)
            continue;
        const boardId = boardMove && Array.isArray(boardMove.product_id) ? Number(boardMove.product_id[0]) : 0;
        const prodId = Array.isArray(mo.product_id) ? Number(mo.product_id[0]) : 0;
        const normBoard = boardMove
            ? (0, boardProductClassifier_1.normalizeBoardProductName)(relationLabel(boardMove.product_id))
            : (0, boardProductClassifier_1.normalizeBoardProductName)(prodName);
        const key = boardId > 0 ? `board:${boardId}` : (prodId > 0 ? `prod:${prodId}` : `norm:${normBoard}`);
        if (!key || key === 'norm:')
            continue;
        const group = byMaterialKey.get(key) || [];
        group.push(mo);
        byMaterialKey.set(key, group);
    }
    const stateRank = (state) => {
        const s = String(state || '').toLowerCase();
        if (s === 'to_close')
            return 3;
        if (s === 'progress')
            return 2;
        return 1;
    };
    const duplicates = [];
    for (const [materialKey, mos] of byMaterialKey.entries()) {
        if (mos.length < 2)
            continue;
        const sorted = [...mos].sort((a, b) => {
            const rankDiff = stateRank(b.state) - stateRank(a.state);
            if (rankDiff !== 0)
                return rankDiff;
            return Number(b.id) - Number(a.id); // newest first among equal states
        });
        duplicates.push({
            materialKey,
            primaryMo: sorted[0],
            duplicateMos: sorted.slice(1),
            combinedQty: mos.reduce((sum, m) => sum + Number(m.product_qty || 0), 0),
        });
    }
    return duplicates;
}
/**
 * Reconciles cutting work orders and MO quantities for all active Manufacturing Orders
 * linked to a Sales Order.
 */
async function reconcileWorkOrderQuantitiesForSaleOrder(client, saleOrderId, options) {
    let so = options?.soName
        ? { id: saleOrderId, name: options.soName }
        : undefined;
    if (!so) {
        const saleOrders = await client.readRecords('sale.order', [saleOrderId], ['id', 'name', 'state']);
        so = saleOrders[0];
    }
    if (!so || String(so.state || '').toLowerCase() === 'cancel')
        return [];
    let resolvedJobSummary = options?.parsedJobSummary;
    if (!resolvedJobSummary) {
        try {
            const combinedResult = await (0, multiJobSummaryCombiner_1.resolveCombinedJobSummaryFromOdooAttachments)(client, so.id, helpers_1.DEFAULT_PARSER_CONFIG);
            if (combinedResult?.combined) {
                resolvedJobSummary = combinedResult.combined;
            }
        }
        catch {
            // Fall back inside reconcileWorkOrderQuantitiesForMo
        }
    }
    // Search active MOs linked to this Sales Order with all needed fields in 1 RPC
    const candidateMos = await client.searchReadRecords('mrp.production', {
        domain: [
            ['origin', 'ilike', so.name],
            ['state', 'not in', ['done', 'cancel']],
        ],
        fields: [
            'id',
            'name',
            'product_id',
            'product_qty',
            'qty_producing',
            'qty_produced',
            'state',
            'origin',
            'company_id',
        ],
        limit: 20,
    });
    if (candidateMos.length === 0) {
        return [];
    }
    // Bulk-fetch raw material moves and open work orders for all candidate MOs in 2 RPCs (instead of 2*N)
    const moIds = candidateMos.map((m) => m.id);
    const allRawMoves = await client
        .searchReadRecords('stock.move', {
        domain: [['raw_material_production_id', 'in', moIds]],
        fields: ['id', 'raw_material_production_id', 'product_id', 'product_uom_qty', 'state'],
        limit: Math.max(200, moIds.length * 50),
    })
        .catch(() => []);
    const allWorkorders = await client
        .searchReadRecords('mrp.workorder', {
        domain: [
            ['production_id', 'in', moIds],
            ['state', 'not in', ['done', 'cancel']],
        ],
        fields: ['id', 'production_id', 'name', 'qty_production', 'qty_producing', 'state'],
        limit: Math.max(100, moIds.length * 20),
    })
        .catch(() => []);
    const rawMovesByMoId = new Map();
    for (const move of allRawMoves) {
        const rmId = Array.isArray(move.raw_material_production_id)
            ? Number(move.raw_material_production_id[0])
            : Number(move.raw_material_production_id || 0);
        if (!rmId)
            continue;
        const list = rawMovesByMoId.get(rmId) || [];
        list.push(move);
        rawMovesByMoId.set(rmId, list);
    }
    const workordersByMoId = new Map();
    for (const wo of allWorkorders) {
        const prodId = Array.isArray(wo.production_id)
            ? Number(wo.production_id[0])
            : Number(wo.production_id || 0);
        if (!prodId)
            continue;
        const list = workordersByMoId.get(prodId) || [];
        list.push(wo);
        workordersByMoId.set(prodId, list);
    }
    const hasAnyCuttingMo = candidateMos.some((mo) => {
        const productName = relationLabel(mo.product_id);
        const moves = rawMovesByMoId.get(mo.id) || [];
        const wos = workordersByMoId.get(mo.id) || [];
        return (isCuttingProductOrWorkOrder(productName) ||
            wos.some((wo) => isCuttingProductOrWorkOrder(undefined, wo.name)) ||
            moves.some((m) => (0, boardProductClassifier_1.isBoardProductName)(relationLabel(m.product_id))));
    });
    // Pre-fetch SO lines and linked PO lines ONCE for the whole Sales Order if any cutting MO exists
    let sharedSoLines = options?.preloadedSoLines;
    let sharedPoLines = options?.preloadedPoLines;
    if (hasAnyCuttingMo) {
        if (!sharedSoLines) {
            sharedSoLines = await client
                .searchReadRecords('sale.order.line', {
                domain: [['order_id', '=', so.id]],
                fields: ['id', 'name', 'product_id', 'product_uom_qty', 'display_type'],
                limit: 100,
            })
                .catch(() => []);
        }
        if (!sharedPoLines) {
            try {
                const pos = await client.searchReadRecords('purchase.order', {
                    domain: [
                        ['origin', 'ilike', so.name],
                        ['state', 'in', ['purchase', 'done']],
                    ],
                    fields: ['id', 'name', 'state'],
                    limit: 5,
                });
                if (pos.length > 0) {
                    sharedPoLines = await client.searchReadRecords('purchase.order.line', {
                        domain: [['order_id', 'in', pos.map((p) => p.id)]],
                        fields: ['id', 'product_id', 'product_qty'],
                        limit: 100,
                    });
                }
                else {
                    sharedPoLines = [];
                }
            }
            catch {
                sharedPoLines = [];
            }
        }
    }
    // Detect duplicate active cutting MOs for the same material on this SO (typically caused by
    // cancelling/unlocking and reconfirming an SO without cancelling the earlier MOs).
    const duplicateGroups = detectDuplicateActiveCuttingMosForSaleOrder(candidateMos, rawMovesByMoId);
    const duplicateMoIds = new Set();
    for (const dupGroup of duplicateGroups) {
        for (const dupMo of dupGroup.duplicateMos) {
            duplicateMoIds.add(dupMo.id);
        }
        const dupNames = dupGroup.duplicateMos.map((m) => `${m.name} (qty ${m.product_qty})`).join(', ');
        const prodLabel = relationLabel(dupGroup.primaryMo.product_id) || dupGroup.materialKey;
        const warningSnippet = `Duplicate active cutting MO detected on ${so.name} for ${prodLabel}`;
        const warningHtml = `<p>⚠️ <strong>Duplicate Active Cutting MO Detected (${so.name})</strong></p>` +
            `<p>Multiple open cutting MOs exist for <strong>${prodLabel}</strong>: primary MO <strong>${dupGroup.primaryMo.name}</strong> (qty ${dupGroup.primaryMo.product_qty}) and duplicate MO(s) <strong>${dupNames}</strong> (combined qty: <strong>${dupGroup.combinedQty}</strong>).</p>` +
            `<p>This typically happens when a Sales Order is unlocked or cancelled and reconfirmed without cancelling previous MOs. Please cancel the duplicate MO(s) in Odoo so board components are not doubled.</p>`;
        await client.postModelChatterMessage('sale.order', so.id, warningHtml, undefined, {
            skipSoSync: true,
            checkExisting: true,
            dedupeSnippet: warningSnippet,
        }).catch(() => null);
        for (const dupMo of dupGroup.duplicateMos) {
            await client.postModelChatterMessage('mrp.production', dupMo.id, warningHtml, undefined, {
                skipSoSync: true,
                checkExisting: true,
                dedupeSnippet: warningSnippet,
            }).catch(() => null);
        }
        await (0, logService_1.logEvent)('warn', 'Duplicate active cutting MOs detected on Sales Order', {
            soId: so.id,
            soName: so.name,
            materialKey: dupGroup.materialKey,
            primaryMo: dupGroup.primaryMo.name,
            duplicateMos: dupGroup.duplicateMos.map((m) => m.name),
            combinedQty: dupGroup.combinedQty,
        }).catch(() => null);
    }
    const results = [];
    const claimedMaterialNames = [];
    for (const candidate of candidateMos) {
        if (duplicateMoIds.has(candidate.id)) {
            continue;
        }
        try {
            const res = await reconcileWorkOrderQuantitiesForMo(client, candidate.id, {
                parsedJobSummary: resolvedJobSummary,
                soId: so.id,
                soName: so.name,
                actorName: options?.actorName,
                excludedMaterialNames: claimedMaterialNames,
                preloadedMo: candidate,
                preloadedRawMoves: rawMovesByMoId.get(candidate.id) || [],
                preloadedWorkorders: workordersByMoId.get(candidate.id) || [],
                preloadedPoLines: sharedPoLines,
                preloadedSoLines: sharedSoLines,
            });
            if (res) {
                results.push(res);
                if (res.matchedMaterial) {
                    claimedMaterialNames.push(res.matchedMaterial);
                }
            }
        }
        catch (err) {
            await (0, logService_1.logEvent)('warn', `Failed to reconcile MO ${candidate.name} work order quantity`, {
                moId: candidate.id,
                soId: saleOrderId,
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }
    return results;
}
/**
 * Reconciles cutting work order quantities given a confirmed Purchase Order.
 */
async function reconcileWorkOrderQuantitiesForPurchaseOrder(client, purchaseOrderId, options) {
    const orders = await client.readRecords('purchase.order', [purchaseOrderId], ['id', 'name', 'origin']);
    const po = orders[0];
    if (!po)
        return [];
    const origin = String(po.origin || '').trim();
    let soNameCandidate = (0, helpers_1.extractSoNameFromOrigin)(origin);
    if (!soNameCandidate && origin.startsWith('WH/MO/')) {
        const mos = await client.searchReadRecords('mrp.production', {
            domain: [['name', '=', origin]],
            fields: ['id', 'name', 'origin'],
            limit: 1,
        });
        if (mos[0]?.origin) {
            soNameCandidate = (0, helpers_1.extractSoNameFromOrigin)(mos[0].origin);
        }
    }
    if (!soNameCandidate)
        return [];
    const saleOrders = await client.searchReadRecords('sale.order', {
        domain: [['name', '=', soNameCandidate]],
        fields: ['id', 'name'],
        limit: 1,
    });
    const so = saleOrders[0];
    if (!so)
        return [];
    return reconcileWorkOrderQuantitiesForSaleOrder(client, so.id, {
        actorName: options?.actorName,
    });
}
