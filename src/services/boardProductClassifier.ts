export function normalizeBoardProductName(value: string | null | undefined): string {
  return String(value || '').toLowerCase().replace(/[×*]/g, ' x ').replace(/\s+/g, ' ').trim();
}

export function isBoardProductName(value: string | null | undefined): boolean {
  const name = normalizeBoardProductName(value);
  if (!name) return false;

  // Services, grooving, drilling, and edge-banding materials are never physical boards.
  if (
    /\b(service|services|grooving|groove|drilling|hinge|edging)\b/.test(name) ||
    name.includes('edge band') ||
    name.includes('edgeband') ||
    name.includes('edging band')
  ) {
    return false;
  }

  // Material and product-family terms found in the Odoo Goods / Boards export.
  if (/\b(board|boards|panel|panels|particle|chipboard|mdf|waterproof|backer|ply|plywood|marine)\b/.test(name)) return true;
  if (/\b(eco board|fixo board|block board|marble sheet|off cuts|offcuts)\b/.test(name)) return true;

  // Some board colors omit the material family and are named only by thickness,
  // for example "Congo 18mm", "Honey Bee 18mm", and "Mahogany 20mm".
  return /\b(?:3|4|6|8|9|12|15|16|18|20|25|30|36)\s*mm\b/.test(name);
}

export function isRawBoardProductName(value: string | null | undefined): boolean {
  if (!isBoardProductName(value)) return false;
  const name = normalizeBoardProductName(value);
  return !name.startsWith('cutting ') && !name.startsWith('cutting+');
}

export function isCuttingServiceProductName(value: string | null | undefined): boolean {
  const name = normalizeBoardProductName(value);
  return name.startsWith('cutting ') || name.startsWith('cutting+');
}

export interface BoardAttributes {
  rawName: string;
  thickness: string | null;
  thicknessMm: number | null;
  substrate: 'mdf' | 'particle' | 'plywood' | 'block_board' | 'eco_board' | 'hardboard' | 'waterproof' | 'other';
  finish: 'gloss' | 'matt' | 'textured' | 'standard';
  colorFamily: string;
}

export interface BoardMismatchResult {
  hasMismatch: boolean;
  mismatchType: 'substrate' | 'size' | 'substrate_and_size' | 'finish';
  requiredAttributes: BoardAttributes;
  loggedAttributes: BoardAttributes;
  description: string;
}

export function isStockExemptEdgeBandingService(value: string | null | undefined): boolean {
  const normalized = String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return (
    normalized.includes('edge banding service') ||
    normalized.includes('edge band service') ||
    normalized.includes('edging banding service') ||
    normalized.includes('edging band service')
  );
}

export function extractThicknessMm(text?: string | null): number | null {
  const str = String(text || '');
  const m = str.match(/\b(\d+(?:\.\d+)?)\s*mm\b/i);
  if (m) {
    return parseFloat(m[1]);
  }
  return null;
}

export function extractBoardAttributes(value: string | null | undefined): BoardAttributes {
  const rawName = String(value || '').trim();
  const normalized = normalizeBoardProductName(rawName);

  const thicknessMm = extractThicknessMm(normalized);
  const thickness = thicknessMm !== null ? `${thicknessMm}mm` : null;

  let substrate: BoardAttributes['substrate'] = 'other';
  if (/\b(hardboard|backer)\b/.test(normalized)) {
    substrate = 'hardboard';
  } else if (/\b(mdf|medium density fiberboard|hdf)\b/.test(normalized)) {
    substrate = 'mdf';
  } else if (/\b(waterproof|water-proof|wpc|pvc)\b/.test(normalized)) {
    substrate = 'waterproof';
  } else if (/\b(particle|chipboard|pb|mfc)\b/.test(normalized)) {
    substrate = 'particle';
  } else if (/\b(ply|plywood|marine)\b/.test(normalized)) {
    substrate = 'plywood';
  } else if (/\b(block board|blockboard)\b/.test(normalized)) {
    substrate = 'block_board';
  } else if (/\b(eco board|fixo board)\b/.test(normalized)) {
    substrate = 'eco_board';
  }

  let finish: BoardAttributes['finish'] = 'standard';
  if (/\b(gloss|high gloss|super gloss|mirror gloss|hg)\b/i.test(normalized)) {
    finish = 'gloss';
  } else if (/\b(matt|matte|super matt|sm)\b/i.test(normalized)) {
    finish = 'matt';
  } else if (/\b(textured|embossed)\b/i.test(normalized)) {
    finish = 'textured';
  }

  const color = normalized
    .replace(/\b\d+(?:\.\d+)?\s*mm\b/g, ' ')
    .replace(/\b\d+\s*[xX]\s*\d+\b/g, ' ')
    .replace(/\b(mdf|medium density fiberboard|hdf|particle board|particle|chipboard|pb|mfc|plywood|ply|marine|block board|blockboard|eco board|fixo board|hardboard|backer|waterproof|water-proof|wpc|pvc)\b/g, ' ')
    .replace(/\b(board|boards|sheet|sheets|panel|panels|wood|timber|finish|standard|gloss|matt|embossed|textured|egger|kronospan|alvic)\b/g, ' ')
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  return {
    rawName,
    thickness,
    thicknessMm,
    substrate,
    finish,
    colorFamily: color,
  };
}

export function areCompatibleFinishes(finishA?: string | null, finishB?: string | null): boolean {
  const a = (finishA || 'standard').toLowerCase();
  const b = (finishB || 'standard').toLowerCase();
  if (a === b) return true;
  // Gloss must NEVER match non-gloss (matt, standard, textured)
  if (a === 'gloss' || b === 'gloss') return false;
  return true;
}

export function areSameColorFamily(colorA: string, colorB: string): boolean {
  if (!colorA || !colorB) return false;
  const a = colorA.trim().toUpperCase();
  const b = colorB.trim().toUpperCase();
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 3 && b.length >= 3) {
    if (a.includes(b) || b.includes(a)) return true;
  }
  return false;
}

export function detectBoardMismatch(
  requiredName: string,
  loggedName: string,
): BoardMismatchResult | null {
  const reqAttr = extractBoardAttributes(requiredName);
  const logAttr = extractBoardAttributes(loggedName);

  if (!isBoardProductName(requiredName) || !isBoardProductName(loggedName)) {
    return null;
  }

  const sameColor = areSameColorFamily(reqAttr.colorFamily, logAttr.colorFamily);
  if (!sameColor) {
    return null;
  }

  const substrateDiff =
    reqAttr.substrate !== 'other' &&
    logAttr.substrate !== 'other' &&
    reqAttr.substrate !== logAttr.substrate;

  const sizeDiff =
    reqAttr.thicknessMm !== null &&
    logAttr.thicknessMm !== null &&
    Math.abs(reqAttr.thicknessMm - logAttr.thicknessMm) > 0.1;

  const finishDiff = !areCompatibleFinishes(reqAttr.finish, logAttr.finish);

  if (!substrateDiff && !sizeDiff && !finishDiff) {
    return null;
  }

  let mismatchType: BoardMismatchResult['mismatchType'] = 'substrate';
  if (substrateDiff && sizeDiff) {
    mismatchType = 'substrate_and_size';
  } else if (sizeDiff) {
    mismatchType = 'size';
  } else if (finishDiff) {
    mismatchType = 'finish';
  }

  const substrateLabels: Record<BoardAttributes['substrate'], string> = {
    mdf: 'MDF',
    particle: 'Particle Board',
    plywood: 'Plywood',
    block_board: 'Block Board',
    eco_board: 'Eco Board',
    hardboard: 'Hardboard',
    waterproof: 'Waterproof Board',
    other: 'Other Substrate',
  };

  const reasons: string[] = [];
  if (substrateDiff) {
    reasons.push(
      `Substrate mismatch: required ${substrateLabels[reqAttr.substrate]} vs logged ${substrateLabels[logAttr.substrate]}`,
    );
  }
  if (sizeDiff) {
    reasons.push(
      `Thickness mismatch: required ${reqAttr.thickness || 'unspecified'} vs logged ${logAttr.thickness || 'unspecified'}`,
    );
  }
  if (finishDiff) {
    reasons.push(
      `Finish mismatch: required ${reqAttr.finish.toUpperCase()} vs logged ${logAttr.finish.toUpperCase()}`,
    );
  }

  return {
    hasMismatch: true,
    mismatchType,
    requiredAttributes: reqAttr,
    loggedAttributes: logAttr,
    description: reasons.join('; '),
  };
}

export interface SheetMaterialTarget {
  name: string;
  thickness_mm?: number | null;
  sheets?: number | null;
  panels?: number | null;
}

export function scoreBoardLineAgainstMaterial(
  lineName: string,
  material: SheetMaterialTarget,
): number {
  const normLine = normalizeBoardProductName(lineName);
  const normMat = normalizeBoardProductName(material.name);

  const lineAttr = extractBoardAttributes(lineName);
  const matAttr = extractBoardAttributes(material.name);

  let score = 0;

  // 1. Thickness check
  const targetThickness = material.thickness_mm ?? matAttr.thicknessMm;
  if (targetThickness && lineAttr.thicknessMm) {
    if (Math.abs(targetThickness - lineAttr.thicknessMm) <= 0.1) {
      score += 30;
    } else {
      score -= 80;
    }
  }

  // 2. Keyword / Material term extraction (exclude generic attributes, substrates, common colors, and thickness numbers)
  const nonMaterialWords = new Set([
    'board', 'boards', 'sheet', 'sheets', 'panel', 'panels', 'cutting',
    'mdf', 'hdf', 'particle', 'chipboard', 'pb', 'mfc', 'plywood', 'ply', 'marine',
    'blockboard', 'block', 'hardboard', 'backer', 'waterproof', 'wpc', 'pvc', 'eco', 'fixo',
    'white', 'black', 'grey', 'gray', 'offwhite', 'cream',
  ]);

  const matWords = normMat
    .split(/[\s_\-/]+/)
    .filter(
      (w) =>
        w.length > 2 &&
        !nonMaterialWords.has(w) &&
        !/^\d+(?:\.\d+)?mm$/.test(w) &&
        !/^\d+$/.test(w),
    );

  // 3. Substrate check
  if (matAttr.substrate !== 'other' && lineAttr.substrate !== 'other') {
    const isBackerPair =
      (normLine.includes('backer') || lineAttr.substrate === 'hardboard') &&
      (normMat.includes('backer') || matAttr.substrate === 'hardboard') &&
      ((lineAttr.substrate === 'mdf' && matAttr.substrate === 'hardboard') ||
        (lineAttr.substrate === 'hardboard' && matAttr.substrate === 'mdf') ||
        lineAttr.substrate === matAttr.substrate);

    if (matAttr.substrate === lineAttr.substrate || isBackerPair) {
      score += 50;
    } else {
      score -= 40;
      // If there are no specific decor keywords (e.g. plain color like White MDF vs White Waterproof),
      // a substrate clash disqualifies the match so distinct plain boards of different substrates are not conflated.
      if (matWords.length === 0) {
        score -= 50;
      }
    }
  }

  // 4. Keyword / Material term scoring
  for (const word of matWords) {
    if (normLine.includes(word)) {
      score += 15;
    }
  }

  // 4. Color family check (Strict Isolation: different color boards must NEVER match)
  if (matAttr.colorFamily && lineAttr.colorFamily) {
    if (areSameColorFamily(matAttr.colorFamily, lineAttr.colorFamily)) {
      score += 25;
    } else {
      score -= 500;
    }
  }

  return score;
}

export function assignBoardLinesToSheetMaterials<
  T extends { name?: string | null; product_id?: unknown; product_uom_qty?: number | null; product_qty?: number | null }
>(
  lines: T[],
  sheetMaterials: SheetMaterialTarget[],
  getLineDisplayName: (line: T) => string,
): Map<SheetMaterialTarget, T[]> {
  const result = new Map<SheetMaterialTarget, T[]>();
  for (const mat of sheetMaterials) {
    result.set(mat, []);
  }

  if (sheetMaterials.length === 0) return result;

  const boardLines = lines.filter((l) => {
    const displayName = getLineDisplayName(l);
    if (!isBoardProductName(displayName)) return false;
    if (/example\s+board/i.test(displayName)) return false;
    if (/optimis?ed\s+panels?/i.test(displayName)) return false;
    return true;
  });


  for (const line of boardLines) {
    const displayName = getLineDisplayName(line);
    let bestMat: SheetMaterialTarget | null = null;
    let bestScore = 0;

    for (const mat of sheetMaterials) {
      const score = scoreBoardLineAgainstMaterial(displayName, mat);
      if (score > bestScore) {
        bestScore = score;
        bestMat = mat;
      }
    }

    if (bestMat && bestScore > 0) {
      result.get(bestMat)?.push(line);
    }
  }

  return result;
}

export interface BoardRecheckHint {
  badge: 'Recheck Type' | 'Recheck Color';
  expectedBoard: string;
  loggedBoard: string;
  requestNote: string;
  logNote: string;
}

export interface BoardRecheckRequirementInput {
  key: string;
  partnerId?: number | null;
  clientName?: string | null;
  productId?: number | null;
  productName: string;
  isFulfilled?: boolean;
}

export interface BoardRecheckLogInput {
  id: string;
  partnerId?: number | null;
  clientName?: string | null;
  productId?: number | null;
  productName: string;
  isReverted?: boolean;
  /** True when this board log already matched a Purchase Order or verified order line (never flag as unexpected). */
  hasVerifiedMatch?: boolean;
}

function makeClientGroupKey(partnerId?: number | null, clientName?: string | null): string {
  const pid = Number(partnerId || 0);
  if (pid > 0) return `id:${pid}`;
  const clean = String(clientName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return clean && clean !== 'pending client matching' ? `name:${clean}` : '';
}

function isSameBoardSpec(
  a: { productId?: number | null; productName: string },
  b: { productId?: number | null; productName: string },
): boolean {
  if (a.productId && b.productId && Number(a.productId) > 0 && Number(a.productId) === Number(b.productId)) {
    return true;
  }
  const attrA = extractBoardAttributes(a.productName);
  const attrB = extractBoardAttributes(b.productName);
  if (
    attrA.colorFamily &&
    attrB.colorFamily &&
    attrA.colorFamily === attrB.colorFamily &&
    attrA.substrate === attrB.substrate &&
    attrA.thicknessMm === attrB.thicknessMm &&
    areCompatibleFinishes(attrA.finish, attrB.finish)
  ) {
    return true;
  }
  return normalizeBoardProductName(a.productName) === normalizeBoardProductName(b.productName);
}

/**
 * Compares each client's pending board requests against their active board logs:
 * - If the logged board IS also expected by that client (even if already fulfilled), NO hint is emitted.
 * - If the logged board is NOT expected by that client AND shares color with an unfulfilled request
 *   but differs in substrate/type (e.g. Light Grey MDF 18mm vs Light Grey Particle 18mm) -> "Recheck Type".
 * - If the logged board is NOT expected by that client AND shares substrate+thickness with an unfulfilled
 *   request but differs in color (e.g. Light Grey MDF 18mm vs White MDF 18mm) -> "Recheck Color".
 */
export function computeBoardRecheckHints(input: {
  expectedRequirements: BoardRecheckRequirementInput[];
  loggedBoards: BoardRecheckLogInput[];
}): {
  byExpectedKey: Record<string, BoardRecheckHint>;
  byLogId: Record<string, BoardRecheckHint>;
} {
  const byExpectedKey: Record<string, BoardRecheckHint> = {};
  const byLogId: Record<string, BoardRecheckHint> = {};

  const reqsByClient = new Map<string, BoardRecheckRequirementInput[]>();
  for (const req of input.expectedRequirements || []) {
    const cKey = makeClientGroupKey(req.partnerId, req.clientName);
    if (!cKey || !req.productName) continue;
    if (!reqsByClient.has(cKey)) reqsByClient.set(cKey, []);
    reqsByClient.get(cKey)!.push(req);
  }

  const logsByClient = new Map<string, BoardRecheckLogInput[]>();
  for (const log of input.loggedBoards || []) {
    if (log.isReverted || log.hasVerifiedMatch) continue;
    const cKey = makeClientGroupKey(log.partnerId, log.clientName);
    if (!cKey || !log.productName) continue;
    if (!logsByClient.has(cKey)) logsByClient.set(cKey, []);
    logsByClient.get(cKey)!.push(log);
  }

  for (const [cKey, allClientReqs] of reqsByClient.entries()) {
    const clientLogs = logsByClient.get(cKey) || [];
    if (!clientLogs.length) continue;

    // Only consider logs that do NOT match ANY expected board for this client
    // ("but if both are expected it's different")
    const unexpectedLogs = clientLogs.filter(
      (log) => !allClientReqs.some((req) => isSameBoardSpec(log, req)),
    );
    if (!unexpectedLogs.length) continue;

    const pendingReqs = allClientReqs.filter((req) => !req.isFulfilled);
    if (!pendingReqs.length) continue;

    for (const req of pendingReqs) {
      const reqAttr = extractBoardAttributes(req.productName);
      for (const log of unexpectedLogs) {
        const logAttr = extractBoardAttributes(log.productName);

        const sameColor = Boolean(
          reqAttr.colorFamily &&
          logAttr.colorFamily &&
          (reqAttr.colorFamily === logAttr.colorFamily ||
            reqAttr.colorFamily.includes(logAttr.colorFamily) ||
            logAttr.colorFamily.includes(reqAttr.colorFamily)),
        );
        const differentSubstrate =
          reqAttr.substrate !== 'other' &&
          logAttr.substrate !== 'other' &&
          reqAttr.substrate !== logAttr.substrate;
        const differentThickness =
          reqAttr.thicknessMm !== null &&
          logAttr.thicknessMm !== null &&
          reqAttr.thicknessMm !== logAttr.thicknessMm;
        const sameSubstrate =
          reqAttr.substrate !== 'other' &&
          logAttr.substrate !== 'other' &&
          reqAttr.substrate === logAttr.substrate;
        const sameThickness =
          reqAttr.thicknessMm === null ||
          logAttr.thicknessMm === null ||
          reqAttr.thicknessMm === logAttr.thicknessMm;

        let badge: BoardRecheckHint['badge'] | null = null;
        if (sameColor && (differentSubstrate || differentThickness)) {
          badge = 'Recheck Type';
        } else if (!sameColor && sameSubstrate && sameThickness && reqAttr.colorFamily && logAttr.colorFamily) {
          badge = 'Recheck Color';
        }

        if (badge) {
          const hint: BoardRecheckHint = {
            badge,
            expectedBoard: req.productName,
            loggedBoard: log.productName,
            requestNote: `${badge} (${log.productName} logged)`,
            logNote: `${badge} (${req.productName} expected)`,
          };
          if (!byExpectedKey[req.key] || badge === 'Recheck Type') {
            byExpectedKey[req.key] = hint;
          }
          if (!byLogId[log.id] || badge === 'Recheck Type') {
            byLogId[log.id] = hint;
          }
        }
      }
    }
  }

  return { byExpectedKey, byLogId };
}
