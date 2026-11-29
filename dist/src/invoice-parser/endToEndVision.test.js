"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const index_1 = require("./index");
const aiInvoiceExtractor_1 = require("./aiInvoiceExtractor");
(0, node_test_1.default)('isVisionConfigured returns true for OpenAI vision models with API key', () => {
    const gpt4oConfig = {
        enabled: true,
        provider: 'openai',
        model: 'gpt-4o',
        baseUrl: '',
        confidenceThreshold: 0.75,
        maxImages: 4,
        apiKeys: {
            openai: 'sk-test-key',
            nvidia: '',
            gemini: '',
            anthropic: '',
            openrouter: '',
        },
    };
    strict_1.default.equal((0, index_1.isVisionConfigured)(gpt4oConfig), true);
    const gpt4oMiniConfig = {
        ...gpt4oConfig,
        model: 'gpt-4o-mini',
    };
    strict_1.default.equal((0, index_1.isVisionConfigured)(gpt4oMiniConfig), true);
});
(0, node_test_1.default)('isVisionConfigured returns false for text-only OpenAI models', () => {
    const o3MiniConfig = {
        enabled: true,
        provider: 'openai',
        model: 'o3-mini',
        baseUrl: '',
        confidenceThreshold: 0.75,
        maxImages: 4,
        apiKeys: {
            openai: 'sk-test-key',
            nvidia: '',
            gemini: '',
            anthropic: '',
            openrouter: '',
        },
    };
    strict_1.default.equal((0, index_1.isVisionConfigured)(o3MiniConfig), false);
});
(0, node_test_1.default)('isVisionConfigured returns true for active NVIDIA vision models', () => {
    const baseNvidiaConfig = {
        enabled: true,
        provider: 'nvidia',
        model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        baseUrl: '',
        confidenceThreshold: 0.75,
        maxImages: 4,
        apiKeys: {
            openai: '',
            nvidia: 'nvapi-test-key',
            gemini: '',
            anthropic: '',
            openrouter: '',
        },
    };
    strict_1.default.equal((0, index_1.isVisionConfigured)(baseNvidiaConfig), true);
    strict_1.default.equal((0, index_1.isVisionConfigured)({ ...baseNvidiaConfig, model: 'google/gemma-3-12b-it' }), true);
    strict_1.default.equal((0, index_1.isVisionConfigured)({ ...baseNvidiaConfig, model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning' }), true);
    strict_1.default.equal((0, index_1.isVisionConfigured)({ ...baseNvidiaConfig, model: 'minimaxai/minimax-m3.1-flash' }), true);
});
(0, node_test_1.default)('deprecated Gemini and NVIDIA model IDs normalize to active models and rotate cleanly', () => {
    strict_1.default.equal((0, aiInvoiceExtractor_1.normalizeGeminiApiModelId)('gemini-2.5-flash'), 'gemini-4-hydrogen');
    strict_1.default.equal((0, aiInvoiceExtractor_1.normalizeGeminiApiModelId)('gemini-2.0-flash'), 'gemini-4-hydrogen');
    strict_1.default.equal((0, aiInvoiceExtractor_1.normalizeGeminiApiModelId)('gemini-1.5-flash'), 'gemini-4-hydrogen');
    strict_1.default.equal((0, aiInvoiceExtractor_1.normalizeGeminiApiModelId)('gemini-2.5-flash-lite'), 'gemini-3.5-flash-lite');
    strict_1.default.equal((0, aiInvoiceExtractor_1.normalizeGeminiApiModelId)('gemini-4-hydrogen'), 'gemini-4-hydrogen');
    strict_1.default.equal((0, aiInvoiceExtractor_1.normalizeNvidiaApiModelId)('google/gemma-4-31b-it'), 'google/gemma-3-12b-it');
    strict_1.default.equal((0, aiInvoiceExtractor_1.normalizeNvidiaApiModelId)('z-ai/glm-5.2'), 'z-ai/glm-5.3-flash');
    strict_1.default.equal((0, aiInvoiceExtractor_1.normalizeNvidiaApiModelId)('nvidia/llama-3.1-nemotron-nano-vl-8b-v1'), 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    strict_1.default.equal((0, aiInvoiceExtractor_1.normalizeNvidiaApiModelId)('nvidia/nemotron-3.5-super-vl-120b-a12b'), 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    const tryOrder = (0, aiInvoiceExtractor_1.buildGeminiModelTryOrder)('gemini-3.8-flash');
    strict_1.default.equal(tryOrder[0], 'gemini-3.8-flash');
    strict_1.default.ok(tryOrder.includes('gemini-4-hydrogen'));
    strict_1.default.ok(tryOrder.includes('gemini-3.5-flash-lite'));
    strict_1.default.ok(!tryOrder.some((m) => /^gemini-(1\.5|2\.0|2\.5)-/.test(m)));
});
(0, node_test_1.default)('isVisionConfigured returns true for Claude and Gemini vision models with keys', () => {
    const claudeConfig = {
        enabled: true,
        provider: 'anthropic',
        model: 'claude-3-7-sonnet-latest',
        baseUrl: '',
        confidenceThreshold: 0.75,
        maxImages: 4,
        apiKeys: {
            openai: '',
            nvidia: '',
            gemini: '',
            anthropic: 'sk-ant-test-key',
            openrouter: '',
        },
    };
    strict_1.default.equal((0, index_1.isVisionConfigured)(claudeConfig), true);
    const geminiConfig = {
        enabled: true,
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        baseUrl: '',
        confidenceThreshold: 0.75,
        maxImages: 4,
        apiKeys: {
            openai: '',
            nvidia: '',
            gemini: 'AIzaSy-test-key',
            anthropic: '',
            openrouter: '',
        },
    };
    strict_1.default.equal((0, index_1.isVisionConfigured)(geminiConfig), true);
});
(0, node_test_1.default)('isVisionConfigured returns false when disabled or missing credentials', () => {
    const disabledConfig = {
        enabled: false,
        provider: 'openai',
        model: 'gpt-4o',
        baseUrl: '',
        confidenceThreshold: 0.75,
        maxImages: 4,
        apiKeys: {
            openai: 'sk-test-key',
            nvidia: '',
            gemini: '',
            anthropic: '',
            openrouter: '',
        },
    };
    strict_1.default.equal((0, index_1.isVisionConfigured)(disabledConfig), false);
    const missingKeyConfig = {
        enabled: true,
        provider: 'openai',
        model: 'gpt-4o',
        baseUrl: '',
        confidenceThreshold: 0.75,
        maxImages: 4,
        apiKeys: {
            openai: '',
            nvidia: '',
            gemini: '',
            anthropic: '',
            openrouter: '',
        },
    };
    const prevEnv = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
        strict_1.default.equal((0, index_1.isVisionConfigured)(missingKeyConfig), false);
    }
    finally {
        if (prevEnv)
            process.env.OPENAI_API_KEY = prevEnv;
    }
});
(0, node_test_1.default)('tracks Gemini model cooldowns after 429/404/503 responses and expires cleanly', () => {
    (0, aiInvoiceExtractor_1.clearGeminiModelCooldowns)();
    const baseNow = 1_700_000_000_000;
    strict_1.default.equal((0, aiInvoiceExtractor_1.isGeminiModelOnCooldown)('gemini-4-hydrogen', baseNow), false);
    (0, aiInvoiceExtractor_1.recordGeminiModelCooldown)('gemini-4-hydrogen', 429, 'Quota exceeded for free_tier_requests per day', baseNow);
    strict_1.default.equal((0, aiInvoiceExtractor_1.isGeminiModelOnCooldown)('gemini-4-hydrogen', baseNow + 60_000), true);
    strict_1.default.equal((0, aiInvoiceExtractor_1.isGeminiModelOnCooldown)('gemini-4-hydrogen', baseNow + 11 * 60_000), false);
    (0, aiInvoiceExtractor_1.recordGeminiModelCooldown)('gemini-3.5-flash-lite', 503, 'Service temporarily overloaded', baseNow);
    strict_1.default.equal((0, aiInvoiceExtractor_1.isGeminiModelOnCooldown)('gemini-3.5-flash-lite', baseNow + 10_000), true);
    strict_1.default.equal((0, aiInvoiceExtractor_1.isGeminiModelOnCooldown)('gemini-3.5-flash-lite', baseNow + 35_000), false);
    (0, aiInvoiceExtractor_1.clearGeminiModelCooldowns)();
});
