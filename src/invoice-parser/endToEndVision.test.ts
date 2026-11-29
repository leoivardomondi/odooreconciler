import assert from 'node:assert/strict';
import test from 'node:test';
import { isVisionConfigured } from './index';
import {
  buildGeminiModelTryOrder,
  clearGeminiModelCooldowns,
  isGeminiModelOnCooldown,
  normalizeGeminiApiModelId,
  normalizeNvidiaApiModelId,
  recordGeminiModelCooldown,
} from './aiInvoiceExtractor';

test('isVisionConfigured returns true for OpenAI vision models with API key', () => {
  const gpt4oConfig = {
    enabled: true,
    provider: 'openai' as const,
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

  assert.equal(isVisionConfigured(gpt4oConfig), true);

  const gpt4oMiniConfig = {
    ...gpt4oConfig,
    model: 'gpt-4o-mini',
  };
  assert.equal(isVisionConfigured(gpt4oMiniConfig), true);
});

test('isVisionConfigured returns false for text-only OpenAI models', () => {
  const o3MiniConfig = {
    enabled: true,
    provider: 'openai' as const,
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

  assert.equal(isVisionConfigured(o3MiniConfig), false);
});

test('isVisionConfigured returns true for active NVIDIA vision models', () => {
  const baseNvidiaConfig = {
    enabled: true,
    provider: 'nvidia' as const,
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

  assert.equal(isVisionConfigured(baseNvidiaConfig), true);
  assert.equal(isVisionConfigured({ ...baseNvidiaConfig, model: 'google/gemma-3-12b-it' }), true);
  assert.equal(isVisionConfigured({ ...baseNvidiaConfig, model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning' }), true);
  assert.equal(isVisionConfigured({ ...baseNvidiaConfig, model: 'minimaxai/minimax-m3.1-flash' }), true);
});

test('deprecated Gemini and NVIDIA model IDs normalize to active models and rotate cleanly', () => {
  assert.equal(normalizeGeminiApiModelId('gemini-2.5-flash'), 'gemini-4-hydrogen');
  assert.equal(normalizeGeminiApiModelId('gemini-2.0-flash'), 'gemini-4-hydrogen');
  assert.equal(normalizeGeminiApiModelId('gemini-1.5-flash'), 'gemini-4-hydrogen');
  assert.equal(normalizeGeminiApiModelId('gemini-2.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(normalizeGeminiApiModelId('gemini-4-hydrogen'), 'gemini-4-hydrogen');

  assert.equal(normalizeNvidiaApiModelId('google/gemma-4-31b-it'), 'google/gemma-3-12b-it');
  assert.equal(normalizeNvidiaApiModelId('z-ai/glm-5.2'), 'z-ai/glm-5.3-flash');
  assert.equal(normalizeNvidiaApiModelId('nvidia/llama-3.1-nemotron-nano-vl-8b-v1'), 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(normalizeNvidiaApiModelId('nvidia/nemotron-3.5-super-vl-120b-a12b'), 'nvidia/nemotron-3.5-super-vl-120b-a12b');

  const tryOrder = buildGeminiModelTryOrder('gemini-3.8-flash');
  assert.equal(tryOrder[0], 'gemini-3.8-flash');
  assert.ok(tryOrder.includes('gemini-4-hydrogen'));
  assert.ok(tryOrder.includes('gemini-3.5-flash-lite'));
  assert.ok(!tryOrder.some((m) => /^gemini-(1\.5|2\.0|2\.5)-/.test(m)));
});

test('isVisionConfigured returns true for Claude and Gemini vision models with keys', () => {
  const claudeConfig = {
    enabled: true,
    provider: 'anthropic' as const,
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
  assert.equal(isVisionConfigured(claudeConfig), true);

  const geminiConfig = {
    enabled: true,
    provider: 'gemini' as const,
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
  assert.equal(isVisionConfigured(geminiConfig), true);
});

test('isVisionConfigured returns false when disabled or missing credentials', () => {
  const disabledConfig = {
    enabled: false,
    provider: 'openai' as const,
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
  assert.equal(isVisionConfigured(disabledConfig), false);

  const missingKeyConfig = {
    enabled: true,
    provider: 'openai' as const,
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
    assert.equal(isVisionConfigured(missingKeyConfig), false);
  } finally {
    if (prevEnv) process.env.OPENAI_API_KEY = prevEnv;
  }
});

test('tracks Gemini model cooldowns after 429/404/503 responses and expires cleanly', () => {
  clearGeminiModelCooldowns();
  const baseNow = 1_700_000_000_000;

  assert.equal(isGeminiModelOnCooldown('gemini-4-hydrogen', baseNow), false);
  recordGeminiModelCooldown('gemini-4-hydrogen', 429, 'Quota exceeded for free_tier_requests per day', baseNow);
  assert.equal(isGeminiModelOnCooldown('gemini-4-hydrogen', baseNow + 60_000), true);
  assert.equal(isGeminiModelOnCooldown('gemini-4-hydrogen', baseNow + 11 * 60_000), false);

  recordGeminiModelCooldown('gemini-3.5-flash-lite', 503, 'Service temporarily overloaded', baseNow);
  assert.equal(isGeminiModelOnCooldown('gemini-3.5-flash-lite', baseNow + 10_000), true);
  assert.equal(isGeminiModelOnCooldown('gemini-3.5-flash-lite', baseNow + 35_000), false);

  clearGeminiModelCooldowns();
});

