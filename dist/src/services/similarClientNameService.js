"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizePhoneticToken = normalizePhoneticToken;
exports.levenshteinDistance = levenshteinDistance;
exports.findSimilarClientPartners = findSimilarClientPartners;
const CLIENT_STOPWORDS = new Set([
    'ltd',
    'limited',
    'company',
    'co',
    'inc',
    'llc',
    'interiors',
    'interior',
    'design',
    'designs',
    'builders',
    'construction',
    'enterprises',
    'enterprise',
    'hardware',
    'trading',
    'general',
    'solutions',
    'services',
    'service',
    'supplies',
    'supply',
    'group',
    'works',
    'studio',
    'kenya',
    'the',
    'and',
    'for',
    'of',
]);
/**
 * Normalize a single name token phonetically so common spelling variants
 * (e.g. Alphonse / Alphonce / Alfonce, Catherine / Katherine, Brian / Bryan,
 * Philip / Phillip, Aggrey / Agrey, Geoffrey / Jeffrey) collapse together.
 */
function normalizePhoneticToken(rawToken) {
    let t = String(rawToken || '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
    if (!t)
        return '';
    t = t
        .replace(/ph/g, 'f')
        .replace(/ck/g, 'k')
        .replace(/c(?=[eiy])/g, 's')
        .replace(/c/g, 'k')
        .replace(/q/g, 'k')
        .replace(/x/g, 'ks')
        .replace(/y/g, 'i')
        .replace(/kh/g, 'k')
        .replace(/gh/g, 'g')
        .replace(/zh/g, 'z')
        .replace(/^ge(?=[o])/g, 'je')
        .replace(/(.)\1+/g, '$1');
    return t;
}
function tokenizeClientName(name) {
    return String(name || '')
        .trim()
        .split(/[\s,./()_-]+/)
        .map((raw) => {
        const clean = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
        return {
            raw,
            clean,
            phonetic: normalizePhoneticToken(clean),
        };
    })
        .filter((tok) => tok.clean.length >= 3 && !CLIENT_STOPWORDS.has(tok.clean));
}
function levenshteinDistance(a, b) {
    if (a === b)
        return 0;
    const m = a.length;
    const n = b.length;
    if (m === 0)
        return n;
    if (n === 0)
        return m;
    let prev = new Array(n + 1);
    let curr = new Array(n + 1);
    for (let j = 0; j <= n; j++)
        prev[j] = j;
    for (let i = 1; i <= m; i++) {
        curr[0] = i;
        const chA = a.charCodeAt(i - 1);
        for (let j = 1; j <= n; j++) {
            const cost = chA === b.charCodeAt(j - 1) ? 0 : 1;
            curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        }
        const tmp = prev;
        prev = curr;
        curr = tmp;
    }
    return prev[n];
}
function areTokensSimilar(a, b) {
    if (!a.clean || !b.clean)
        return { matched: false, score: 0, kind: 'fuzzy' };
    if (a.clean === b.clean) {
        return { matched: true, score: 90, kind: 'exact' };
    }
    if (a.phonetic.length >= 3 && a.phonetic === b.phonetic) {
        return { matched: true, score: 88, kind: 'phonetic' };
    }
    // Edit distance on phonetic forms (catches e.g. Alphonse vs Alfons, Catherine vs Katheryn)
    const minPhonLen = Math.min(a.phonetic.length, b.phonetic.length);
    const maxPhonLen = Math.max(a.phonetic.length, b.phonetic.length);
    if (minPhonLen >= 4 && maxPhonLen - minPhonLen <= 2) {
        const pDist = levenshteinDistance(a.phonetic, b.phonetic);
        const maxAllowed = minPhonLen >= 7 ? 2 : 1;
        if (pDist <= maxAllowed) {
            return { matched: true, score: pDist === 1 ? 80 : 72, kind: 'fuzzy' };
        }
    }
    // Edit distance on raw clean forms
    const minLen = Math.min(a.clean.length, b.clean.length);
    const maxLen = Math.max(a.clean.length, b.clean.length);
    if (minLen >= 4 && maxLen - minLen <= 2) {
        const dist = levenshteinDistance(a.clean, b.clean);
        const maxAllowed = minLen >= 7 ? 2 : 1;
        if (dist <= maxAllowed) {
            return { matched: true, score: dist === 1 ? 78 : 70, kind: 'fuzzy' };
        }
    }
    return { matched: false, score: 0, kind: 'fuzzy' };
}
/**
 * Find other clients in the catalog whose names are very similar to the selected client
 * (phonetic variants like Alphonse/Alphonce/Alfonce, 1–2 letter typos, or shared first/last names).
 */
function findSimilarClientPartners(selected, catalog, limit = 8) {
    const selectedName = String(selected.name || '').trim();
    const selectedId = Number(selected.partnerId || 0);
    if (!selectedName || !catalog.length)
        return [];
    const selectedTokens = tokenizeClientName(selectedName);
    const selectedFullPhonetic = normalizePhoneticToken(selectedName);
    if (!selectedTokens.length && selectedFullPhonetic.length < 4)
        return [];
    const matches = [];
    for (const cand of catalog) {
        if (!cand || !cand.name)
            continue;
        if (selectedId > 0 && Number(cand.partnerId) === selectedId)
            continue;
        if (cand.name.trim().toLowerCase() === selectedName.toLowerCase())
            continue;
        const candTokens = tokenizeClientName(cand.name);
        const candFullPhonetic = normalizePhoneticToken(cand.name);
        let bestScore = 0;
        let wholeNameMatch = false;
        const matchedTokens = new Set();
        let reason = '';
        // 1. Whole-name phonetic / fuzzy check
        if (selectedFullPhonetic.length >= 4 && candFullPhonetic.length >= 4) {
            if (selectedFullPhonetic === candFullPhonetic) {
                bestScore = 100;
                wholeNameMatch = true;
                reason = 'Almost identical spelling / pronunciation';
            }
            else if (Math.abs(selectedFullPhonetic.length - candFullPhonetic.length) <= 2) {
                const fullDist = levenshteinDistance(selectedFullPhonetic, candFullPhonetic);
                const maxFullDist = Math.min(selectedFullPhonetic.length, candFullPhonetic.length) >= 8 ? 2 : 1;
                if (fullDist <= maxFullDist) {
                    bestScore = 95;
                    wholeNameMatch = true;
                    reason = 'Very close full name spelling';
                }
            }
        }
        // 2. Token-by-token comparison (distinct candidate tokens so one word cannot double-count)
        let tokenHitCount = 0;
        const usedCandIndices = new Set();
        for (const sTok of selectedTokens) {
            let bestCandIdx = -1;
            let bestRes = null;
            for (let ci = 0; ci < candTokens.length; ci += 1) {
                if (usedCandIndices.has(ci))
                    continue;
                const res = areTokensSimilar(sTok, candTokens[ci]);
                if (res.matched && (!bestRes || res.score > bestRes.score)) {
                    bestRes = res;
                    bestCandIdx = ci;
                }
            }
            if (bestRes && bestCandIdx >= 0) {
                usedCandIndices.add(bestCandIdx);
                const cTok = candTokens[bestCandIdx];
                tokenHitCount += 1;
                matchedTokens.add(cTok.raw);
                if (bestRes.score > bestScore) {
                    bestScore = bestRes.score;
                    reason =
                        bestRes.kind === 'exact'
                            ? `Shares name "${cTok.raw}"`
                            : bestRes.kind === 'phonetic'
                                ? `Similar sounding name ("${sTok.raw}" vs "${cTok.raw}")`
                                : `Very similar spelling ("${sTok.raw}" vs "${cTok.raw}")`;
                }
            }
        }
        // 3. First-name spelling/phonetic variant check (e.g. "ALFONCE OKOTH" vs "ALPHONCE OTIENO",
        // "CATHERINE ..." vs "KATHERINE ..."). Never match on a shared surname alone (e.g. "OKOTH").
        const sFirst = selectedTokens[0];
        const cFirst = candTokens[0];
        const firstNameRes = sFirst && cFirst ? areTokensSimilar(sFirst, cFirst) : null;
        const isFirstNameVariantMatch = Boolean(firstNameRes?.matched &&
            firstNameRes.kind !== 'exact' &&
            sFirst &&
            cFirst &&
            Math.min(sFirst.clean.length, cFirst.clean.length) >= 5);
        // Require at least 2 close/matching name parts whenever both names have 2+ tokens,
        // UNLESS it is a whole-name match or a distinctive first-name spelling/phonetic variant.
        // This prevents false warnings from sharing only a surname (e.g. "ALFONCE OKOTH" vs "JAMES OKOTH").
        const requiredTokenHits = Math.min(selectedTokens.length, candTokens.length) >= 2 ? 2 : 1;
        if (!wholeNameMatch && tokenHitCount < requiredTokenHits && !isFirstNameVariantMatch) {
            continue;
        }
        if (tokenHitCount >= 2) {
            bestScore = Math.min(100, bestScore + 10);
            if (!wholeNameMatch) {
                reason = `Close match on ${tokenHitCount} names (${Array.from(matchedTokens).slice(0, 2).join(', ')})`;
            }
        }
        else if (isFirstNameVariantMatch && !wholeNameMatch && sFirst && cFirst) {
            bestScore = Math.min(bestScore, 88);
            reason = `Similar first name ("${sFirst.raw}" vs "${cFirst.raw}")`;
        }
        if (bestScore >= 70) {
            matches.push({
                partnerId: cand.partnerId,
                name: cand.name,
                phone: cand.phone ?? null,
                email: cand.email ?? null,
                score: bestScore,
                matchedTokens: Array.from(matchedTokens),
                reason: reason || 'Similar client name',
            });
        }
    }
    matches.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return matches.slice(0, Math.max(1, limit));
}
