/**
 * AI-Powered M-Pesa Transaction Categorization Service
 *
 * Uses configured AI providers (OpenAI, NVIDIA, Gemini, Anthropic, OpenRouter)
 * to analyze M-Pesa transaction notes/details and determine the best-fit category.
 *
 * Includes a keyword-based fallback system when AI is unavailable, with special
 * emphasis on Transport-related keyword detection.
 */

import { getSettings } from '../models/repositories';
import { execute, getDatabaseDialect, queryAll } from '../models/db';
import { AiExtractionConfig } from '../models/types';
import { getGeminiOAuthAccessToken } from './geminiOAuthService';

// ─── Category Definitions ───────────────────────────────────────────────

const MPESA_CATEGORIES = [
  'staff_lunch_expense',
  'staff_transport_expense',
  'staff_overtime_expense',
  'staff_loading_expense',
  'advance_salary',
  'staff_loan',
  'transport_expense',
  'office_water_expense',
  'supplier_payment',
  'customer_receipt',
  'mpesa_charge',
  'cash_withdrawal',
  'refunds',
  'outgoing_payment',
  'bank_transfer',
  'internal_transfer',
  'unknown',
] as const;

type MpesaCategory = (typeof MPESA_CATEGORIES)[number];

interface MpesaCategoryTrainingRule {
  id: string;
  matchScope: 'any' | 'notes' | 'details' | 'counterparty' | 'raw';
  matchText: string;
  category: MpesaCategory;
  source: 'manual' | 'ai' | 'review';
  sampleText: string | null;
  confidence: number;
  active: boolean;
  hitCount: number;
  createdAt: string;
  updatedAt: string;
}

type CategorizationTextInput = {
  details: string;
  counterparty: string | null;
  direction: string;
  paidIn: number | null;
  withdrawn: number | null;
  phoneNumber?: string | null;
  rawDetails?: string;
  notes?: string | null;
};

const CATEGORY_LABELS: Record<MpesaCategory, string> = {
  staff_lunch_expense: 'Staff lunch',
  staff_transport_expense: 'Staff transport',
  staff_overtime_expense: 'Staff overtime',
  staff_loading_expense: 'Loading',
  advance_salary: 'Advance Salary',
  staff_loan: 'Staff loan',
  transport_expense: 'Transport',
  office_water_expense: 'Office water',
  supplier_payment: 'Supplier payment',
  customer_receipt: 'Customer receipt',
  mpesa_charge: 'M-Pesa charge',
  cash_withdrawal: 'Cash withdrawal',
  refunds: 'Refunds',
  outgoing_payment: 'Outgoing payment',
  bank_transfer: 'Bank transfer',
  internal_transfer: 'Internal transfer',
  unknown: 'Unknown',
};

const CATEGORY_DESCRIPTIONS: Record<MpesaCategory, string> = {
  staff_lunch_expense: 'Payment for staff meals/lunch, usually smaller amounts paid around mid-morning or lunchtime',
  staff_transport_expense: 'Transport fare for staff members, e.g. paying boda boda, tuk-tuk, matatu, uber, taxi for work-related staff movement',
  staff_overtime_expense: 'Overtime payment to staff members',
  staff_loading_expense: 'Payment for loading or offloading cargo, materials, boards, or trucks (e.g. paying casuals or workers for loading/offloading orders)',
  advance_salary: 'Salary advance given to an employee before payday',
  staff_loan: 'Loan given to a staff member',
  transport_expense: 'General transport expense — carrying/delivering goods/materials, paying for truck/lorry/tuktuk/pickup transport, fuel for delivery, logistics. Includes paying boda boda, tuk-tuk, or any vehicle for moving items between locations (e.g. "carrying boards from timsales", "transport of marine boards", "delivery to site")',
  office_water_expense: 'Payment for office drinking water, water dispenser refills',
  supplier_payment: 'Payment to a supplier/vendor for Purchase Orders (POs), materials, vendor bills, paybill, till number, or merchant payment',
  customer_receipt: 'Money received from a customer/client',
  mpesa_charge: 'M-Pesa transaction charges/fees',
  cash_withdrawal: 'Cash withdrawal from M-Pesa agent',
  refunds: 'Refund — returning money to a customer/client, sales refund, reversing a payment, commission/token payment',
  outgoing_payment: 'General outgoing payment that doesn\'t fit other categories',
  bank_transfer: 'Transfer to/from a bank account',
  internal_transfer: 'Internal transfer between own accounts/numbers, money sent to/deposited into a bank account, moving funds to own bank',
  unknown: 'Unable to determine category',
};

const TRAINING_STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'for',
  'from',
  'in',
  'into',
  'is',
  'of',
  'on',
  'or',
  'paid',
  'payment',
  'to',
  'the',
  'this',
  'that',
  'via',
  'with',
  'ya',
]);

function normalizeCategoryText(value: string | null | undefined) {
  return String(value || '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCategorizationText(input: CategorizationTextInput) {
  const noteText = String(input.notes || '').trim();
  const rawDetails = String(input.rawDetails || '').trim();
  const parts = [
    input.details,
    noteText,
    input.counterparty || '',
    rawDetails,
  ]
    .map((value) => String(value || '').trim())
    .filter(Boolean);

  return {
    noteText,
    rawDetails,
    combined: parts.join(' '),
    detailsOnly: String(input.details || '').trim(),
    counterpartyOnly: String(input.counterparty || '').trim(),
  };
}

function extractCategoryCandidatesFromText(value: string): MpesaCategory[] {
  const normalized = normalizeCategoryText(value);
  if (!normalized) {
    return [];
  }

  const candidates: MpesaCategory[] = [];

  for (const rule of OTHER_CATEGORY_KEYWORDS) {
    if (rule.patterns.some((pattern) => pattern.test(normalized))) {
      candidates.push(rule.category);
    }
  }

  return [...new Set(candidates)];
}

function scoreTrainingMatch(rule: MpesaCategoryTrainingRule, text: {
  notes: string;
  details: string;
  counterparty: string;
  rawDetails: string;
  combined: string;
}) {
  const sources: Array<[MpesaCategoryTrainingRule['matchScope'], string]> = [
    ['notes', text.notes],
    ['details', text.details],
    ['counterparty', text.counterparty],
    ['raw', text.rawDetails],
    ['any', text.combined],
  ];

  const scopeTexts = sources.filter(([scope]) => rule.matchScope === scope || rule.matchScope === 'any');
  let matched = false;
  for (const [, scopeText] of scopeTexts) {
    if (scopeText && normalizeCategoryText(scopeText).includes(rule.matchText)) {
      matched = true;
      break;
    }
  }

  if (!matched) {
    return null;
  }

  const specificity = Math.min(30, rule.matchText.length);
  const sourceBoost = rule.source === 'manual' ? 10 : rule.source === 'review' ? 6 : 3;
  const scopeBoost = rule.matchScope === 'notes' ? 8 : rule.matchScope === 'details' ? 6 : rule.matchScope === 'counterparty' ? 5 : 2;
  const hitBoost = Math.min(8, Math.max(0, rule.hitCount - 1));

  return specificity + sourceBoost + scopeBoost + hitBoost;
}

async function loadActiveMpesaCategoryTrainingRules(): Promise<MpesaCategoryTrainingRule[]> {
  const rows = await queryAll<{
    id: string;
    match_scope: string;
    match_text: string;
    category: string;
    source: string;
    sample_text: string | null;
    confidence: number | string | null;
    active: number | boolean;
    hit_count: number | string | null;
    created_at: string;
    updated_at: string;
  }>(
    `
      SELECT
        id,
        match_scope,
        match_text,
        category,
        source,
        sample_text,
        confidence,
        active,
        hit_count,
        created_at,
        updated_at
      FROM mpesa_category_training_rules
      WHERE active = 1
      ORDER BY updated_at DESC, hit_count DESC, LENGTH(match_text) DESC
      LIMIT 250
    `,
  );

  return rows
    .map((row) => ({
      id: row.id,
      matchScope: (['any', 'notes', 'details', 'counterparty', 'raw'].includes(row.match_scope)
        ? row.match_scope
        : 'any') as MpesaCategoryTrainingRule['matchScope'],
      matchText: normalizeCategoryText(row.match_text),
      category: MPESA_CATEGORIES.includes(row.category as MpesaCategory)
        ? (row.category as MpesaCategory)
        : 'unknown',
      source: (['manual', 'ai', 'review'].includes(row.source) ? row.source : 'manual') as MpesaCategoryTrainingRule['source'],
      sampleText: row.sample_text || null,
      confidence: Number(row.confidence || 1) || 1,
      active: Boolean(row.active),
      hitCount: Number(row.hit_count || 1) || 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }))
    .filter((row) => Boolean(row.matchText) && row.category !== 'unknown');
}

function buildTrainingPhraseCandidates(input: CategorizationTextInput): Array<{
  matchScope: MpesaCategoryTrainingRule['matchScope'];
  matchText: string;
  sampleText: string;
}> {
  const text = getCategorizationText(input);
  const noteTokens = normalizeCategoryText(text.noteText)
    .split(' ')
    .filter((token) => token && !TRAINING_STOP_WORDS.has(token));
  const detailTokens = normalizeCategoryText(text.detailsOnly)
    .split(' ')
    .filter((token) => token && !TRAINING_STOP_WORDS.has(token));
  const counterpartyTokens = normalizeCategoryText(text.counterpartyOnly)
    .split(' ')
    .filter((token) => token && !TRAINING_STOP_WORDS.has(token));
  const combinedTokens = normalizeCategoryText(text.combined)
    .split(' ')
    .filter((token) => token && !TRAINING_STOP_WORDS.has(token));

  const candidates: Array<{
    matchScope: MpesaCategoryTrainingRule['matchScope'];
    matchText: string;
    sampleText: string;
  }> = [];

  if (text.noteText) {
    const candidate = normalizeCategoryText(text.noteText);
    if (candidate.length >= 3) {
      candidates.push({ matchScope: 'notes', matchText: candidate.slice(0, 80), sampleText: text.noteText });
    }

    if (noteTokens.length >= 2) {
      candidates.push({
        matchScope: 'notes',
        matchText: noteTokens.slice(0, 4).join(' '),
        sampleText: text.noteText,
      });
    }
  }

  if (detailTokens.length >= 2) {
    candidates.push({
      matchScope: 'details',
      matchText: detailTokens.slice(0, 4).join(' '),
      sampleText: text.detailsOnly,
    });
  }

  if (counterpartyTokens.length >= 2) {
    candidates.push({
      matchScope: 'counterparty',
      matchText: counterpartyTokens.slice(0, 4).join(' '),
      sampleText: text.counterpartyOnly,
    });
  }

  if (combinedTokens.length >= 2) {
    candidates.push({
      matchScope: 'any',
      matchText: combinedTokens.slice(0, 4).join(' '),
      sampleText: text.combined,
    });
  }

  return candidates
    .map((candidate) => ({
      ...candidate,
      matchText: candidate.matchText.trim(),
      sampleText: candidate.sampleText.trim(),
    }))
    .filter((candidate, index, list) => {
      if (!candidate.matchText || candidate.matchText.length < 3) {
        return false;
      }
      return list.findIndex((entry) => entry.matchScope === candidate.matchScope && entry.matchText === candidate.matchText) === index;
    });
}

async function saveMpesaCategoryTrainingRule(input: {
  category: MpesaCategory;
  matchScope: MpesaCategoryTrainingRule['matchScope'];
  matchText: string;
  sampleText: string;
  source?: MpesaCategoryTrainingRule['source'];
  confidence?: number;
}) {
  const normalizedMatchText = normalizeCategoryText(input.matchText);
  if (!normalizedMatchText || normalizedMatchText.length < 3) {
    return;
  }

  const id = `${input.matchScope}:${normalizedMatchText}:${input.category}`;
  const dialect = getDatabaseDialect();
  const source = input.source || 'manual';
  const confidence = Number.isFinite(input.confidence as number) ? Math.max(0, Math.min(1, Number(input.confidence))) : 1;

  if (dialect === 'mysql') {
    await execute(
      `
        INSERT INTO mpesa_category_training_rules (
          id, match_scope, match_text, category, source, sample_text, confidence, active, hit_count, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON DUPLICATE KEY UPDATE
          source = VALUES(source),
          sample_text = VALUES(sample_text),
          confidence = GREATEST(confidence, VALUES(confidence)),
          active = 1,
          hit_count = hit_count + 1,
          updated_at = CURRENT_TIMESTAMP
      `,
      [id, input.matchScope, normalizedMatchText, input.category, source, input.sampleText.slice(0, 1000), confidence],
    );
    return;
  }

  await execute(
    `
      INSERT INTO mpesa_category_training_rules (
        id, match_scope, match_text, category, source, sample_text, confidence, active, hit_count, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(match_scope, match_text, category)
      DO UPDATE SET
        source = excluded.source,
        sample_text = excluded.sample_text,
        confidence = MAX(confidence, excluded.confidence),
        active = 1,
        hit_count = hit_count + 1,
        updated_at = CURRENT_TIMESTAMP
    `,
    [id, input.matchScope, normalizedMatchText, input.category, source, input.sampleText.slice(0, 1000), confidence],
  );
}

export async function trainMpesaCategoryFromTransaction(input: {
  category: MpesaCategory;
  details: string;
  counterparty: string | null;
  direction: string;
  paidIn: number | null;
  withdrawn: number | null;
  phoneNumber?: string | null;
  rawDetails?: string;
  notes?: string | null;
  source?: 'manual' | 'ai' | 'review';
}) {
  const candidates = buildTrainingPhraseCandidates(input);
  if (candidates.length === 0) {
    return;
  }

  const preferred =
    candidates.find((candidate) => candidate.matchScope === 'notes') ||
    candidates.find((candidate) => candidate.matchScope === 'details') ||
    candidates[0];

  if (!preferred) {
    return;
  }

  await saveMpesaCategoryTrainingRule({
    category: input.category,
    matchScope: preferred.matchScope,
    matchText: preferred.matchText,
    sampleText: preferred.sampleText,
    source: input.source || 'manual',
    confidence: input.source === 'ai' ? 0.7 : 1,
  });
}

// ─── Transport Keyword System ───────────────────────────────────────────

/**
 * Comprehensive transport-related keyword patterns.
 * These are organized into tiers by signal strength.
 */

interface TransportKeywordRule {
  /** The regex pattern to match */
  pattern: RegExp;
  /** Weight contributed if matched (higher = stronger signal) */
  weight: number;
  /** Human-readable label for why this matched */
  label: string;
}

const TRANSPORT_KEYWORD_RULES: TransportKeywordRule[] = [
  // ── TIER 1: Explicit transport vehicle mentions (strongest signals) ──
  {
    pattern: /\b(tuk[ -]?tuk|tuktuk|tuk tuk)\b/i,
    weight: 10,
    label: 'Mentions tuk-tuk (three-wheeler transport)',
  },
  {
    pattern: /\b(boda[ -]?boda|bodaboda|boda boda)\b/i,
    weight: 10,
    label: 'Mentions boda boda (motorcycle transport)',
  },
  {
    pattern: /\b(lorry|lorries|matatu|matatus|pick[ -]?up|pickup)\b/i,
    weight: 9,
    label: 'Mentions lorry/matatu/pickup vehicle',
  },
  {
    pattern: /\b(taxi|uber|bolt|little ride|nduthi|motorbike|motorcycle)\b/i,
    weight: 8,
    label: 'Mentions taxi/uber/bolt/motorcycle',
  },
  {
    pattern: /\b(truck|trailer|canter|fuso|mitsubishi|isuzu|hiace|nissan|probox)\b/i,
    weight: 9,
    label: 'Mentions truck/canter/transport vehicle brand',
  },
  {
    pattern: /\b(driver|turnboy|loader|conductor|rider)\b/i,
    weight: 7,
    label: 'Mentions driver/turnboy/loader/conductor/rider',
  },
  {
    pattern: /\b(pick[ -]?up|pickup)\b.*\b(load|loaded|loading|carry|carrying|board|goods|material)\b/i,
    weight: 9,
    label: 'Pickup loading/carrying goods or boards',
  },
  {
    pattern: /\b(load|loaded|loading|carry|carrying)\b.*\b(pick[ -]?up|pickup)\b/i,
    weight: 9,
    label: 'Loading/carrying onto a pickup',
  },

  // ── TIER 2: Transport action words ──
  {
    pattern: /\b(transport|transporting|transportation|delivery|delivering|deliveries)\b/i,
    weight: 9,
    label: 'Mentions transport/delivery explicitly',
  },
  {
    pattern: /\b(carrying|carry|carried|ferrying|ferry|hauling|haul|bringing|bring)\b/i,
    weight: 8,
    label: 'Mentions carrying/ferrying/hauling/bringing goods',
  },
  {
    pattern: /\b(loading|offloading|load|offload|unload|unloading)\b/i,
    weight: 6,
    label: 'Mentions loading/offloading',
  },
  {
    pattern: /\b(moving|move|moved|shifting|shift)\s+(goods|items|boards|materials?|stock|supplies)\b/i,
    weight: 8,
    label: 'Mentions moving/shifting goods/materials',
  },
  {
    pattern: /\b(collection|collecting|collect|pick[ -]?up|drop[ -]?off)\b.*\b(from|to|at)\b/i,
    weight: 6,
    label: 'Mentions collection/pickup/drop-off with location',
  },

  // ── TIER 3: Goods/materials being transported ──
  {
    pattern: /\b(boards?|timber|marine\s*boards?|plywood|mdf|chipboard|lumber|hardwood|softwood)\b.*\b(carry|transport|deliver|load|from)\b/i,
    weight: 8,
    label: 'Mentions boards/timber being carried/transported',
  },
  {
    pattern: /\b(carry|transport|deliver|load|from)\b.*\b(boards?|timber|marine\s*boards?|plywood|mdf|chipboard|lumber)\b/i,
    weight: 8,
    label: 'Transport action combined with boards/timber',
  },

  // ── TIER 4: Location-based transport indicators ──
  {
    pattern: /\b(from|to)\s+(timsales|comp[iy]ly|kikomi|industrial\s*area|mombasa\s*road|lunga\s*lunga|jkia|airport|nakuru|mombasa|kisumu|eldoret)\b/i,
    weight: 5,
    label: 'Mentions transport between known locations',
  },
  {
    pattern: /\b(from|to)\s+\w+\b.*\b(carry|transport|deliver|move|send)\b/i,
    weight: 5,
    label: 'Location-to-location transport action',
  },

  // ── TIER 5: Transport cost/payment patterns ──
  {
    pattern: /\b(fuel|diesel|petrol|gasoline|fueling)\b/i,
    weight: 6,
    label: 'Mentions fuel/diesel/petrol (often transport-related)',
  },
  {
    pattern: /\b(road\s*(toll|fee)|parking|weighbridge)\b/i,
    weight: 5,
    label: 'Mentions road toll/parking/weighbridge',
  },
  {
    pattern: /\b(per\s*(trip|load|delivery|board|item|km|kilometer))\b/i,
    weight: 5,
    label: 'Per-trip or per-load pricing',
  },

  // ── TIER 6: Paying for transport ──
  {
    pattern: /\b(pay|paying|paid|payment)\b.*\b(transport|fare|delivery|boda|tuk[ -]?tuk|lorry|truck|driver)\b/i,
    weight: 7,
    label: 'Payment explicitly for transport/delivery',
  },
  {
    pattern: /\b(pay|paying|paid)\s+\w+\s+(for|wa)\s+(transport|fare|delivery|carrying)\b/i,
    weight: 7,
    label: 'Paying someone for transport/carrying',
  },
  {
    pattern: /\b(pay|paying|paid)\s+(lakeland|driver|boda|tuk)\b/i,
    weight: 7,
    label: 'Paying a transport provider by name/keyword',
  },

  // ── TIER 7: Kenyan transport context ──
  {
    pattern: /\b(stage|bus\s*stop|bus\s*stage|terminus)\b/i,
    weight: 4,
    label: 'Mentions stage/bus stop/terminus',
  },
  {
    pattern: /\b(site|workshop|factory|warehouse|godown|yard)\b.*\b(delivery|transport|carry|move)\b/i,
    weight: 5,
    label: 'Site/factory/warehouse delivery context',
  },
];

/**
 * Keyword rules for other categories (used in fallback classification)
 */
interface CategoryKeywordRule {
  category: MpesaCategory;
  patterns: RegExp[];
}

const OTHER_CATEGORY_KEYWORDS: CategoryKeywordRule[] = [
  {
    category: 'staff_lunch_expense',
    patterns: [
      /\b(lunch|luch|lunc|lunck|food|meal|eating|breakfast|dinner|supper|snacks?|chai|tea)\b/i,
      /\b(restaurant|cafe|hotel|kibandaski|eatery)\b/i,
      /\b(lunch|luch|lunc|food)\s+(for|ya)\s+(staff|workers?|employees?|wafanyi|casuals?)\b/i,
      /\b(sugar\s*(for|purchase|office)?|milk|detergents?|soaps?|kitchen\s*(staff|supplies)?)\b/i,
    ],
  },
  {
    category: 'staff_transport_expense',
    patterns: [
      /\b(staff|employee|worker|casuals?)\b.*\b(fare|taxi|uber|matatu|bus)\b/i,
      /\b(fare|taxi|uber|matatu)\b.*\b(staff|employee|worker|casuals?)\b/i,
      /\b(matatu\s*fare|taxi\s*fare|uber\s*fare)\b/i,
    ],
  },
  {
    category: 'staff_overtime_expense',
    patterns: [
      /\b(overtime|ot\b|extra\s*hours|night\s*shift|weekend\s*work)\b/i,
      /\b(overtime\s*(done|worked|on|\d+th|\d+st|\d+nd|\d+rd)?)\b/i,
      /\b(sunday\s*overtime|worked\s*on\s*holiday|holiday|id[ -]?aldha|eid|overtime\s*(for|worked|done)?)\b/i,
    ],
  },
  {
    category: 'staff_loading_expense',
    patterns: [
      /\b(loading|offloading|offloaded|loaded|offload|unload|unloading|loaders?)\b/i,
      /\b(casuals?|casual|vibaria|kibarua)\b.*\b(loading|offloading|load|offload)\b/i,
      /\b(loading|offloading|load|offload)\b.*\b(casuals?|casual|order|boards?|trucks?|mzenge|juma)\b/i,
    ],
  },
  {
    category: 'advance_salary',
    patterns: [
      /\b(salary\s*advance|advance\s*salary|advance\s*pay|wages?\s*advance|adv\s*salary|salary\s*adv|adv\s*pay)\b/i,
      /\b(advance\s*(for|to|paid)?\s*[a-z]+|advances?\b|taken\s*as\s*advance)\b/i,
    ],
  },
  {
    category: 'staff_loan',
    patterns: [
      /\b(loan|staff\s*loan|employee\s*loan|mkopo)\b/i,
    ],
  },
  {
    category: 'transport_expense',
    patterns: [
      /\b(boda[ -]?boda|bodaboda|boda\s*services?|boda\s*fare|boda|nduthi)\b/i,
      /\b(joseph\s*ouma(\s*ochieng)?|joseph\s*ochieng)\b/i,
      /\b(pick[ -]?up|pickup|tuk[ -]?tuk|tuktuk|tuk tuk)\b/i,
      /\b(lorry|canter|truck|fuso|trailer)\s*(transport|carrying|delivery)?\b/i,
      /\b(carrying|transport|deliver|load)\s+(boards?|timber|materials?|marine|plywood|mdf|goods|cargo|order)?\b/i,
      /\b(courier|easy\s*coach|lakeland|logistics|carrying\s*tools|carrring\s*tools)\b/i,
      /\b(transport|tuktuk|tuk\s*tuk|boda)\s*(from|to|for)\s*(timsales|comply|pabari|tiptop|tip\s*top|site|client|fundi)\b/i,
    ],
  },
  {
    category: 'office_water_expense',
    patterns: [
      /\b(water|maifan|mineral\s*water|dispenser|drinking\s*water|aqua)\b/i,
    ],
  },
  {
    category: 'supplier_payment',
    patterns: [
      /\b(supplier|vendor|wholesale|distributor|merchant|till|paybill|pay\s*bill|buy\s*goods)\b/i,
      /\b(payment\s*(to|for)\s*(supplier|vendor|company))\b/i,
      /\b(po\s*#?\s*\d+|purchase\s*order|lpo)\b/i,
      /\b(coolant|sharpening|blades?|spanner|fabricator(\s*deposit)?|lipping)\b/i,
    ],
  },
  {
    category: 'customer_receipt',
    patterns: [
      /\b(customer|client)\b.*\b(receipt|deposit|payment)\b/i,
    ],
  },
  {
    category: 'mpesa_charge',
    patterns: [
      /\b(charge|charges|fee|fees|transaction\s*cost|till\s*charges?)\b/i,
    ],
  },
  {
    category: 'cash_withdrawal',
    patterns: [
      /\b(withdraw|withdrawal|cash\s*out|agent\s*withdraw)\b/i,
    ],
  },
  {
    category: 'refunds',
    patterns: [
      /\b(refund|refunds?|refunding|reversal|reversing|reverse|customer\s*refund|sales\s*refund|so\s*\d*\s*refund|refund\s*so\s*\d*)\b/i,
      /\b(token|commission)\s+(to|for|ya|bringing|brought)\b/i,
      /\b(token|commission)\b/i,
    ],
  },
  {
    category: 'bank_transfer',
    patterns: [
      /\b(banked(\s*abc)?|deposited?\s+(to|into|in)\s+([a-z0-9\s]{1,30}\s+)?bank)\b/i,
      /\b(deposited?\s*(to|into|in)\s*(the\s+)?(abc|kcb|equity|coop|cooperative|nbk|stanbic|absa|ncba|dtb|family|stanchart|citibank)?(\s*bank)?)\b/i,
      /\b(bank\s*transfer|transfer\s*to\s*bank|transfer[r]?ed\s*to\s*([a-z0-9\s]{1,20}\s+)?bank|bank\s*deposit|deposit\s*to\s*bank|sent?\s*to\s*(the\s+)?bank)\b/i,
      /\b(bank|kcb|equity|coop|cooperative|nbk|stanbic|absa|standard\s*chartered|ncba|dtb|family\s*bank)\b.*\b(transfer|send|deposit)\b/i,
      /\b(transfer|send|deposit)\b.*\b(bank|account)\b/i,
    ],
  },
  {
    category: 'internal_transfer',
    patterns: [
      /\b(own\s*(account|number)|between\s*(my|own|accounts))\b/i,
      /\b(sent|send|deposited|deposit)\s+(to|into|in)\s+(the\s+)?(bank|account|abc|kcb|equity|coop|stanbic|absa|ncba)\b/i,
      /\b(sent|send)\s+to\s+(the\s+)?bank\b/i,
      /\b(deposited|deposit)\s+(to|into|in)\b/i,
    ],
  },
];

// ─── AI Provider Configuration ──────────────────────────────────────────

const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
const NVIDIA_CHAT_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

// ─── AI Prompt Builder ──────────────────────────────────────────────────

function buildCategoryPrompt(input: {
  details: string;
  counterparty: string | null;
  direction: string;
  amount: number | null;
  phoneNumber: string | null;
  notes?: string | null;
  rawDetails?: string;
}): string {
  const categoryList = MPESA_CATEGORIES.map(
    (cat) => `  - "${cat}": ${CATEGORY_DESCRIPTIONS[cat]}`,
  ).join('\n');

  return [
    'You are an expert M-Pesa transaction categorizer for a Kenyan furniture manufacturing business (Urban Vibe Interior Design).',
    '',
    'Analyze the M-Pesa transaction below and assign the SINGLE best-fitting category.',
    'Return a JSON object with "category", "confidence" (0.0-1.0), and "reason" (brief explanation).',
    'Do NOT include markdown, code fences, or any text outside the JSON.',
    '',
    'CATEGORIES:',
    categoryList,
    '',
    '- "transport_expense" is for ALL transport, logistics, carrying boards/materials, deliveries, and local transport services including "boda", "boda service", "boda services", "boda fare", "tuktuk", "courier", "Joseph Ouma Ochieng", "George Okullo", and lorry/truck/pickup.',
    '- "staff_transport_expense" is strictly for public passenger fare (e.g. "matatu fare", "bus fare", "taxi fare", "uber fare") when personal staff movement is explicitly specified without boda/tuktuk.',
    '- "staff_overtime_expense" is for overtime payments to staff/casuals (e.g. "overtime 24th", "ot").',
    '- "staff_loading_expense" is for loading and offloading payments (e.g. "casuals offloaded...", "offloading", "loading", "unloading").',
    '- "staff_lunch_expense" is for buying food/meals for staff/casuals (e.g. "lunch for staff", "luch", "food").',
    '- "advance_salary" is for salary advances to employees (e.g. "salary advance", "adv salary").',
    '- "staff_loan" is for loans to employees (e.g. "staff loan", "mkopo").',
    '- "supplier_payment" is for paying a supplier/vendor for Purchase Orders (POs) (e.g. mentions of "PO 631", "purchase order", "LPO", or vendor till/paybill).',
    '- "customer_receipt" is money RECEIVED (paidIn), not sent.',
    '- "office_water_expense" is specifically for drinking water/dispenser refills.',
    '- "refunds" is for returning money (refunds, sales refund, reversal, commission/token payments e.g. "token to beatrice comply").',
    '- "internal_transfer" is for money sent/deposited to own bank accounts (e.g. "sent to the bank", "deposited to ABC bank").',
    '- "bank_transfer" is for transfers between different bank accounts.',
    '- If the note mentions a PO number (e.g. "PO 631", "PO 789") or purchase order, choose "supplier_payment".',
    '- If the note mentions "boda", "boda service", "boda services", "boda fare", or refers to Joseph Ouma Ochieng (boda driver), ALWAYS choose "transport_expense".',
    '- If the note mentions "loading" or "offloading", choose "staff_loading_expense".',
    '- If the note mentions "overtime", choose "staff_overtime_expense".',
    '- If the note mentions "luch" or "lunch" or "food", choose "staff_lunch_expense".',
    '- If the note says refund/reversal/return money, choose "refunds" even when the transaction is an outgoing payment.',
    '- If the note mentions lunch/meal/food for staff, choose "staff_lunch_expense".',
    '- If the note is clearly describing a different business rule, trust the note first, then the details, then the counterparty, then raw details.',
    '- Use "unknown" only if genuinely ambiguous.',
    '',
    'TRANSACTION TO CATEGORIZE:',
    `  Details: ${input.details}`,
    input.notes ? `  Notes: ${input.notes}` : '',
    `  Counterparty: ${input.counterparty || 'N/A'}`,
    `  Direction: ${input.direction}`,
    `  Amount: ${input.amount !== null ? `KES ${input.amount.toLocaleString('en-KE', { minimumFractionDigits: 2 })}` : 'N/A'}`,
    `  Phone: ${input.phoneNumber || 'N/A'}`,
    input.rawDetails ? `  Raw Notes: ${input.rawDetails}` : '',
    '',
    'Return ONLY valid JSON:',
  ].join('\n');
}

function categoryResponseSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['category', 'confidence', 'reason'],
    properties: {
      category: {
        type: 'string',
        enum: [...MPESA_CATEGORIES],
      },
      confidence: {
        type: 'number',
        minimum: 0,
        maximum: 1,
      },
      reason: {
        type: 'string',
        maxLength: 300,
      },
    },
  };
}

// ─── Keyword-Based Fallback Categorization ──────────────────────────────

export interface TransportKeywordAnalysis {
  /** Whether this transaction likely relates to transport */
  isTransport: boolean;
  /** Confidence score 0-1 based on keyword matches */
  confidence: number;
  /** Which keyword rules matched */
  matchedRules: Array<{ label: string; weight: number }>;
  /** Total weight score from matched rules */
  totalWeight: number;
  /** Whether this is staff transport vs goods transport */
  subType: 'staff_transport' | 'goods_transport' | 'unknown';
}

/**
 * Analyze transaction text for transport-related keywords.
 * Returns detailed analysis including which rules matched and confidence.
 */
export function analyzeTransportKeywords(input: {
  details: string;
  counterparty: string | null;
  rawDetails?: string;
  direction: string;
}): TransportKeywordAnalysis {
  const combinedText = [
    input.details,
    input.counterparty || '',
    input.rawDetails || '',
  ]
    .filter(Boolean)
    .join(' ');

  const matchedRules: Array<{ label: string; weight: number }> = [];
  let totalWeight = 0;

  for (const rule of TRANSPORT_KEYWORD_RULES) {
    if (rule.pattern.test(combinedText)) {
      matchedRules.push({ label: rule.label, weight: rule.weight });
      totalWeight += rule.weight;
    }
  }

  // Determine sub-type
  let subType: TransportKeywordAnalysis['subType'] = 'unknown';
  if (matchedRules.length > 0) {
    const staffIndicators = /\b(staff|employee|worker|personal\s*transport|fare\s*for\s*(me|him|her))\b/i;
    const goodsIndicators = /\b(goods|boards?|timber|marine|materials?|items?|stock|supplies|delivery|carrying|loading|cargo|hauling)\b/i;

    const hasStaff = staffIndicators.test(combinedText);
    const hasGoods = goodsIndicators.test(combinedText);

    const isBodaOrTuktukOrLocalCourier = /\b(boda|tuk[ -]?tuk|joseph\s*ouma|joseph\s*ochieng|george\s*okullo|courier|lakeland)\b/i.test(combinedText);
    if (isBodaOrTuktukOrLocalCourier) {
      subType = 'goods_transport';
    } else if (hasGoods && !hasStaff) {
      subType = 'goods_transport';
    } else if (hasStaff && !hasGoods) {
      subType = 'staff_transport';
    } else if (hasGoods && hasStaff) {
      subType = 'goods_transport'; // Default to goods if both present
    } else {
      // Check vehicle type for hint
      if (/\b(truck|lorry|canter|trailer|pick[ -]?up|boda|tuk[ -]?tuk)\b/i.test(combinedText)) {
        subType = 'goods_transport';
      } else if (/\b(taxi|uber|bolt|matatu)\b/i.test(combinedText)) {
        subType = 'staff_transport';
      }
    }
  }

  // Calculate confidence from weight
  // Max possible weight is sum of all rule weights ≈ 167
  // Use a logarithmic scale: confidence = min(1, log2(weight+1) / log2(maxWeight+1))
  const maxPossibleWeight = TRANSPORT_KEYWORD_RULES.reduce((sum, r) => sum + r.weight, 0);
  const confidence =
    totalWeight > 0
      ? Math.min(1, Math.log2(totalWeight + 1) / Math.log2(maxPossibleWeight + 1))
      : 0;

  return {
    isTransport: totalWeight >= 5, // Minimum threshold: at least one moderate signal
    confidence: Math.round(confidence * 100) / 100,
    matchedRules,
    totalWeight,
    subType,
  };
}

/**
 * Keyword-based fallback categorization for all categories.
 * Used when AI is unavailable or as a supplement.
 */
export function categorizeByKeywords(input: {
  details: string;
  counterparty: string | null;
  direction: string;
  paidIn: number | null;
  withdrawn: number | null;
  notes?: string | null;
  rawDetails?: string;
}): {
  category: MpesaCategory;
  confidence: number;
  reason: string;
  method: 'keyword';
} {
  const combinedText = [
    input.details,
    input.notes || '',
    input.counterparty || '',
    input.rawDetails || '',
  ]
    .filter(Boolean)
    .join(' ');

  // First check transport (most nuanced)
  const transportAnalysis = analyzeTransportKeywords({
    details: input.details,
    counterparty: input.counterparty,
    rawDetails: input.rawDetails,
    direction: input.direction,
  });

  if (transportAnalysis.isTransport && transportAnalysis.confidence >= 0.3) {
    const category: MpesaCategory =
      transportAnalysis.subType === 'staff_transport'
        ? 'staff_transport_expense'
        : 'transport_expense';

    return {
      category,
      confidence: transportAnalysis.confidence,
      reason: `Matched transport keywords: ${transportAnalysis.matchedRules
        .slice(0, 3)
        .map((r) => r.label)
        .join('; ')}`,
      method: 'keyword',
    };
  }

  // Check other categories
  for (const rule of OTHER_CATEGORY_KEYWORDS) {
    const matchCount = rule.patterns.filter((p) => p.test(combinedText)).length;
    if (matchCount > 0) {
      const confidence = Math.min(0.85, 0.4 + matchCount * 0.2);
      const matchedPatterns = rule.patterns
        .filter((p) => p.test(combinedText))
        .slice(0, 2);
      return {
        category: rule.category,
        confidence: Math.round(confidence * 100) / 100,
        reason: `Matched keyword patterns: ${matchedPatterns.map((p) => p.source).join(', ')}`,
        method: 'keyword',
      };
    }
  }

  // Default based on direction
  if (input.direction === 'in' || (input.paidIn && input.paidIn > 0)) {
    return {
      category: 'customer_receipt',
      confidence: 0.3,
      reason: 'Default: incoming payment with no specific category match',
      method: 'keyword',
    };
  }

  if (
    input.direction === 'out' ||
    (input.withdrawn && input.withdrawn > 0)
  ) {
    return {
      category: 'outgoing_payment',
      confidence: 0.3,
      reason: 'Default: outgoing payment with no specific category match',
      method: 'keyword',
    };
  }

  return {
    category: 'unknown',
    confidence: 0.1,
    reason: 'Unable to determine category from available text',
    method: 'keyword',
  };
}

async function resolveStrongCategorizationOverride(input: CategorizationTextInput): Promise<{
  category: MpesaCategory;
  confidence: number;
  reason: string;
} | null> {
  const text = getCategorizationText(input);
  const manualCandidates: Array<{ category: MpesaCategory; confidence: number; reason: string }> = [];

  for (const category of extractCategoryCandidatesFromText(text.noteText)) {
    manualCandidates.push({
      category,
      confidence: 0.98,
      reason: `Note explicitly mentions ${CATEGORY_LABELS[category]}.`,
    });
  }

  for (const category of extractCategoryCandidatesFromText(text.detailsOnly)) {
    manualCandidates.push({
      category,
      confidence: 0.82,
      reason: `Details strongly match ${CATEGORY_LABELS[category]}.`,
    });
  }

  for (const category of extractCategoryCandidatesFromText(text.counterpartyOnly)) {
    manualCandidates.push({
      category,
      confidence: 0.72,
      reason: `Counterparty text suggests ${CATEGORY_LABELS[category]}.`,
    });
  }

  const trainingRules = await loadActiveMpesaCategoryTrainingRules().catch(() => []);
  let bestTraining: { category: MpesaCategory; confidence: number; reason: string; score: number } | null = null;

  for (const rule of trainingRules) {
    const score = scoreTrainingMatch(rule, {
      notes: text.noteText,
      details: text.detailsOnly,
      counterparty: text.counterpartyOnly,
      rawDetails: text.rawDetails,
      combined: text.combined,
    });
    if (score === null) {
      continue;
    }

    const candidateConfidence = Math.max(0.6, Math.min(0.99, rule.confidence || 1));
    const reason = `Learned rule matched "${rule.sampleText || rule.matchText}".`;
    if (!bestTraining || score > bestTraining.score) {
      bestTraining = {
        category: rule.category,
        confidence: candidateConfidence,
        reason,
        score,
      };
    }
  }

  const sortedManual = manualCandidates.sort((left, right) => right.confidence - left.confidence);
  const bestManual = sortedManual[0] || null;

  if (!bestManual && !bestTraining) {
    return null;
  }

  // Explicit note keyword match (0.98 confidence) takes precedence over generic or low-specificity training rules
  const isGenericTraining = bestTraining?.category === 'outgoing_payment' || bestTraining?.category === 'unknown';
  const chosen =
    bestManual && bestManual.confidence >= 0.98 && (isGenericTraining || bestManual.category !== bestTraining?.category)
      ? bestManual
      : bestTraining && (!bestManual || (!isGenericTraining && bestTraining.score >= 20) || bestTraining.confidence > bestManual.confidence)
        ? bestTraining
        : bestManual;

  if (!chosen) {
    return null;
  }

  return {
    category: chosen.category,
    confidence: chosen.confidence,
    reason: chosen.reason,
  };
}

// ─── AI API Call Helpers ────────────────────────────────────────────────

function extractChatOutputText(response: any): string {
  const message = response?.choices?.[0]?.message;
  const content = message?.content || message?.reasoning_content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) => (typeof part?.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function extractGeminiOutputText(response: any): string {
  return (response?.candidates?.[0]?.content?.parts || [])
    .map((part: any) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function extractAnthropicOutputText(response: any): string {
  return (response?.content || [])
    .map((part: any) => (part?.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function stripJsonFence(value: string): string {
  return value
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function extractJsonObjectText(value: string): string {
  const stripped = stripJsonFence(value);
  const directStart = stripped.indexOf('{');
  if (directStart < 0) return stripped;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = directStart; index < stripped.length; index += 1) {
    const char = stripped[index];
    if (escaped) { escaped = false; continue; }
    if (char === '\\') { escaped = true; continue; }
    if (char === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return stripped.slice(directStart, index + 1);
    }
  }
  return stripped.slice(directStart);
}

function isTextOnlyNvidiaModel(model: string): boolean {
  const m = model.trim().toLowerCase();
  return /^openai\/gpt-oss-/i.test(m) || m === 'nvidia/nemotron-3.5-lightning-30b-a3b' || m === 'nvidia/nemotron-3-ultra-550b-a55b';
}

function defaultModelForProvider(provider: AiExtractionConfig['provider']): string {
  switch (provider) {
    case 'nvidia': return 'nvidia/nemotron-3.5-lightning-30b-a3b';
    case 'gemini': return 'gemini-4-hydrogen';
    case 'anthropic': return 'claude-3-7-sonnet-latest';
    case 'openrouter': return 'google/gemma-4-31b-it:free';
    case 'openai':
    default: return 'gpt-4o';
  }
}

// ─── AI API Calls ───────────────────────────────────────────────────────

async function callOpenAiCompatibleCategoryApi(input: {
  provider: 'openai' | 'nvidia' | 'openrouter';
  apiKey: string;
  model: string;
  baseUrl: string;
  prompt: string;
}): Promise<string> {
  const defaultUrl =
    input.provider === 'nvidia'
      ? NVIDIA_CHAT_URL
      : input.provider === 'openrouter'
        ? OPENROUTER_CHAT_URL
        : OPENAI_CHAT_URL;
  const endpoint = input.baseUrl
    ? `${input.baseUrl.replace(/\/+$/, '')}/chat/completions`
    : defaultUrl;

  const body: Record<string, unknown> = {
    model: input.model,
    temperature: 0,
    max_tokens: 500,
    messages: [
      {
        role: 'user',
        content: input.provider === 'nvidia' && isTextOnlyNvidiaModel(input.model)
          ? input.prompt
          : [{ type: 'text', text: input.prompt }],
      },
    ],
  };

  if (input.provider !== 'nvidia') {
    body.response_format = { type: 'json_object' };
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      'Content-Type': 'application/json',
      ...(input.provider === 'openrouter'
        ? {
            'HTTP-Referer': 'https://app.urbanvibeinteriordesign.co.ke',
            'X-Title': 'M-Pesa Categorization',
          }
        : {}),
    },
    body: JSON.stringify(body),
  });

  const responseJson = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      responseJson?.error?.message ||
      responseJson?.detail ||
      responseJson?.message ||
      JSON.stringify(responseJson || {}).slice(0, 500) ||
      `${input.provider} API returned HTTP ${response.status}.`;
    throw new Error(`${input.provider} API returned HTTP ${response.status}: ${message}`);
  }

  return extractChatOutputText(responseJson);
}

async function callGeminiCategoryApi(input: {
  apiKey?: string;
  accessToken?: string;
  projectId?: string;
  model: string;
  baseUrl: string;
  prompt: string;
}): Promise<string> {
  if (process.env.DISABLE_GEMINI === 'true') {
    throw new Error('Google Gemini API is currently disabled (DISABLE_GEMINI=true).');
  }
  const rawModel = input.model.trim().replace(/^models\//i, '') || 'gemini-4-hydrogen';
  const legacyGeminiMap: Record<string, string> = {
    'gemini-2.5-flash': 'gemini-4-hydrogen',
    'gemini-2.5-pro': 'gemini-4-hydrogen',
    'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
    'gemini-2.0-flash': 'gemini-4-hydrogen',
    'gemini-2.0-flash-lite': 'gemini-3.5-flash-lite',
    'gemini-1.5-flash': 'gemini-4-hydrogen',
    'gemini-1.5-pro': 'gemini-4-hydrogen',
    'gemini-3.8-flash-lite': 'gemini-3.5-flash-lite',
  };
  const primaryModel = legacyGeminiMap[rawModel.toLowerCase()] || rawModel;
  const modelsToTry = [
    ...new Set([primaryModel, 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']),
  ];
  const baseUrl = input.baseUrl.replace(/\/+$/, '') || GEMINI_BASE_URL;

  let response: Response | null = null;
  let responseJson: any = null;
  for (const model of modelsToTry) {
    const endpoint = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    response = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(45000),
      headers: {
        'Content-Type': 'application/json',
        ...(input.accessToken
          ? {
              Authorization: `Bearer ${input.accessToken}`,
              ...(input.projectId ? { 'x-goog-user-project': input.projectId } : {}),
            }
          : { 'X-goog-api-key': input.apiKey || '' }),
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: input.prompt }],
          },
        ],
        generationConfig: {
          temperature: 0,
          response_mime_type: 'application/json',
        },
      }),
    });

    responseJson = await response.json().catch(() => null);
    if (response.ok) break;
    if ((response.status === 404 || response.status === 429) && modelsToTry.length > 1) continue;
    break;
  }

  if (!response || !response.ok) {
    throw new Error(responseJson?.error?.message || `Gemini API returned HTTP ${response?.status || '#'}.`);
  }

  return extractGeminiOutputText(responseJson);
}

async function callAnthropicCategoryApi(input: {
  apiKey: string;
  model: string;
  baseUrl: string;
  prompt: string;
}): Promise<string> {
  const endpoint = input.baseUrl
    ? `${input.baseUrl.replace(/\/+$/, '')}/messages`
    : ANTHROPIC_MESSAGES_URL;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'x-api-key': input.apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: input.model,
      max_tokens: 500,
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: input.prompt }],
        },
      ],
    }),
  });

  const responseJson = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(responseJson?.error?.message || `Anthropic API returned HTTP ${response.status}.`);
  }

  return extractAnthropicOutputText(responseJson);
}

// ─── Main AI Categorization Function ────────────────────────────────────

export interface AiCategoryResult {
  category: MpesaCategory;
  categoryLabel: string;
  confidence: number;
  reason: string;
  method: 'ai' | 'keyword';
  aiProvider?: string;
  aiModel?: string;
  /** Transport-specific keyword analysis (always populated) */
  transportAnalysis: TransportKeywordAnalysis;
}

/**
 * Use AI to categorize an M-Pesa transaction based on its notes/details.
 *
 * Falls back to keyword-based categorization if:
 * - No AI provider is configured
 * - The AI call fails
 * - AI_INVOICE_EXTRACTION_ENABLED is not set
 *
 * @param input - Transaction details to categorize
 * @returns Categorization result with category, confidence, and reasoning
 */
export async function categorizeWithAi(input: {
  details: string;
  counterparty: string | null;
  direction: string;
  paidIn: number | null;
  withdrawn: number | null;
  phoneNumber?: string | null;
  notes?: string | null;
  rawDetails?: string;
}): Promise<AiCategoryResult> {
  // Always run keyword analysis for transport insights
  const transportAnalysis = analyzeTransportKeywords({
    details: input.details,
    counterparty: input.counterparty,
    rawDetails: input.rawDetails,
    direction: input.direction,
  });

  const strongOverride = await resolveStrongCategorizationOverride(input);
  if (strongOverride) {
    return {
      category: strongOverride.category,
      categoryLabel: CATEGORY_LABELS[strongOverride.category],
      confidence: strongOverride.confidence,
      reason: strongOverride.reason,
      method: 'keyword',
      transportAnalysis,
    };
  }

  // Try AI first
  const aiResult = await tryAiCategorization(input);

  if (aiResult) {
    return {
      ...aiResult,
      transportAnalysis,
    };
  }

  // Fallback to keyword-based
  const keywordResult = categorizeByKeywords({
    details: input.details,
    counterparty: input.counterparty,
    direction: input.direction,
    paidIn: input.paidIn,
    withdrawn: input.withdrawn,
    notes: input.notes,
    rawDetails: input.rawDetails,
  });

  return {
    ...keywordResult,
    categoryLabel: CATEGORY_LABELS[keywordResult.category],
    transportAnalysis,
  };
}

async function tryAiCategorization(input: {
  details: string;
  counterparty: string | null;
  direction: string;
  paidIn: number | null;
  withdrawn: number | null;
  phoneNumber?: string | null;
  notes?: string | null;
  rawDetails?: string;
}): Promise<{
  category: MpesaCategory;
  categoryLabel: string;
  confidence: number;
  reason: string;
  method: 'ai';
  aiProvider: string;
  aiModel: string;
} | null> {
  try {
    const settings = await getSettings();
    const config = settings?.ai;

    if (!config?.enabled || config.provider === 'disabled') {
      return null;
    }

    let apiKey = config.apiKeys?.[config.provider];
    let accessToken = '';
    let projectId = '';
    if (config.provider === 'gemini' && config.geminiOAuth?.connected) {
      try {
        const oauth = await getGeminiOAuthAccessToken();
        accessToken = oauth.accessToken;
        projectId = oauth.projectId;
        apiKey = '';
      } catch (err) {
        console.warn('Google Gemini OAuth token refresh failed, attempting fallback to API Key if available:', err instanceof Error ? err.message : String(err));
        apiKey = config.apiKeys?.gemini || '';
      }
    }
    if (!apiKey && !accessToken) return null;

    const model = config.model?.trim() || defaultModelForProvider(config.provider);
    const prompt = buildCategoryPrompt({
      details: input.details,
      counterparty: input.counterparty,
      direction: input.direction,
      amount: input.direction === 'in' ? input.paidIn : input.withdrawn,
      phoneNumber: input.phoneNumber || null,
      notes: input.notes || null,
      rawDetails: input.rawDetails,
    });

    let outputText = '';

    if (config.provider === 'openai' || config.provider === 'nvidia' || config.provider === 'openrouter') {
      outputText = await callOpenAiCompatibleCategoryApi({
        provider: config.provider,
        apiKey,
        model,
        baseUrl: config.baseUrl,
        prompt,
      });
    } else if (config.provider === 'gemini') {
      outputText = await callGeminiCategoryApi({
        apiKey,
        accessToken,
        projectId,
        model,
        baseUrl: config.baseUrl,
        prompt,
      });
    } else if (config.provider === 'anthropic') {
      outputText = await callAnthropicCategoryApi({
        apiKey,
        model,
        baseUrl: config.baseUrl,
        prompt,
      });
    }

    if (!outputText) return null;

    const jsonText = extractJsonObjectText(outputText);
    const parsed = JSON.parse(jsonText) as { category?: unknown; confidence?: unknown; reason?: unknown };

    const category: MpesaCategory = MPESA_CATEGORIES.includes(parsed.category as MpesaCategory)
      ? (parsed.category as MpesaCategory)
      : 'unknown';
    const confidence =
      typeof parsed.confidence === 'number' &&
      parsed.confidence >= 0 &&
      parsed.confidence <= 1
        ? Math.round(parsed.confidence * 100) / 100
        : 0.5;
    const reason =
      typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim().slice(0, 300)
        : `AI categorized as ${CATEGORY_LABELS[category]}`;

    return {
      category,
      categoryLabel: CATEGORY_LABELS[category],
      confidence,
      reason,
      method: 'ai',
      aiProvider: config.provider,
      aiModel: model,
    };
  } catch {
    return null;
  }
}

// ─── Batch Categorization ───────────────────────────────────────────────

export interface BatchCategoryInput {
  id: string;
  details: string;
  counterparty: string | null;
  direction: string;
  paidIn: number | null;
  withdrawn: number | null;
  phoneNumber?: string | null;
  notes?: string | null;
  rawDetails?: string;
}

export interface BatchCategoryResult {
  id: string;
  category: MpesaCategory;
  categoryLabel: string;
  confidence: number;
  reason: string;
  method: 'ai' | 'keyword';
  transportAnalysis: TransportKeywordAnalysis;
}

/**
 * Categorize multiple transactions in batch.
 * Respects rate limits by introducing delays between AI calls.
 */
export async function categorizeBatchWithAi(
  transactions: BatchCategoryInput[],
): Promise<BatchCategoryResult[]> {
  const results: BatchCategoryResult[] = [];
  const chunkSize = 5;

  for (let i = 0; i < transactions.length; i += chunkSize) {
    const chunk = transactions.slice(i, i + chunkSize);
    const chunkResults = await Promise.all(
      chunk.map(async (tx) => {
        const result = await categorizeWithAi(tx);
        return { id: tx.id, ...result };
      })
    );
    results.push(...chunkResults);

    // Rate limiting: small delay between chunk calls
    if (i + chunkSize < transactions.length) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  return results;
}

// ─── Transport Keyword Extraction (Public API) ──────────────────────────

/**
 * Extract the key transport-indicating words from a transaction's notes.
 * Useful for displaying to users WHY something was categorized as Transport.
 */
export function extractTransportIndicators(input: {
  details: string;
  counterparty: string | null;
  rawDetails?: string;
}): string[] {
  const analysis = analyzeTransportKeywords({
    details: input.details,
    counterparty: input.counterparty,
    rawDetails: input.rawDetails,
    direction: 'out',
  });

  // Extract the actual matched words from the text
  const combinedText = [
    input.details,
    input.counterparty || '',
    input.rawDetails || '',
  ]
    .filter(Boolean)
    .join(' ');

  const indicators: string[] = [];

  // Extract specific transport keywords found in the text
  const transportTerms = [
    'tuktuk', 'tuk tuk', 'boda boda', 'bodaboda', 'boda',
    'lorry', 'truck', 'pickup', 'pick-up', 'canter', 'matatu',
    'transport', 'delivery', 'delivering', 'carrying', 'carry',
    'loading', 'offloading', 'ferrying', 'hauling',
    'fuel', 'diesel', 'petrol',
    'driver', 'turnboy', 'loader',
    'fare', 'trip',
  ];

  for (const term of transportTerms) {
    const regex = new RegExp(`\\b${term}\\b`, 'i');
    if (regex.test(combinedText)) {
      indicators.push(term);
    }
  }

  // Also add matched rule labels as insights
  if (analysis.matchedRules.length > 0) {
    for (const rule of analysis.matchedRules.slice(0, 3)) {
      if (!indicators.some((ind) => rule.label.toLowerCase().includes(ind.toLowerCase()))) {
        indicators.push(rule.label);
      }
    }
  }

  return [...new Set(indicators)].slice(0, 8);
}

/**
 * Get all transport-related keyword rules for display/analysis purposes.
 * Useful for admin UI to show what patterns are being detected.
 */
export function getTransportKeywordRules(): TransportKeywordRule[] {
  return TRANSPORT_KEYWORD_RULES;
}

/**
 * Get all category definitions for display purposes.
 */
export function getCategoryDefinitions(): Record<MpesaCategory, string> {
  return { ...CATEGORY_DESCRIPTIONS };
}

export { MPESA_CATEGORIES, CATEGORY_LABELS };
export type { MpesaCategory };
