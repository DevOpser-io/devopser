/**
 * Claude model settings for Amazon Bedrock (bedrock-runtime).
 *
 * Claude Sonnet 4.5 reaches end of life on Bedrock on April 8, 2027 (AWS
 * Health notice, Dec 2026). Its replacement, Claude Sonnet 5.5, differs in
 * two ways that matter here:
 *   - a non-default temperature or top_p returns HTTP 400, and
 *   - it thinks before answering unless told not to, which adds output
 *     tokens and a thinking block ahead of the text.
 *
 * Every Bedrock call goes through prepareConverseParams / prepareInvokeParams,
 * so one request shape keeps working on Nova, older Claude and newer Claude
 * models, and a stored or configured Sonnet 4.5 ID runs on Sonnet 5.5.
 */

// US cross-region profile, as before (same IAM and data routing). The
// global. profile is 10% cheaper but needs the IAM policy to allow it.
const DEFAULT_CLAUDE_MODEL_ID = 'us.anthropic.claude-sonnet-5-5';

// Model IDs that stop working at end of life, mapped to their replacement.
const RETIRED_MODEL_IDS = {
  'us.anthropic.claude-sonnet-4-5-20250929-v1:0': 'us.anthropic.claude-sonnet-5-5',
  'global.anthropic.claude-sonnet-4-5-20250929-v1:0': 'global.anthropic.claude-sonnet-5-5',
  'anthropic.claude-sonnet-4-5-20250929-v1:0': 'us.anthropic.claude-sonnet-5-5'
};

/** Swap a retiring model ID for its replacement; any other ID is returned as is. */
function upgradeModelId(modelId) {
  if (!modelId) return modelId;
  return RETIRED_MODEL_IDS[modelId] || modelId;
}

function isClaude(modelId) {
  return /anthropic\.claude-/.test(String(modelId || ''));
}

// Claude 5 family, Opus 4.7/4.8, Fable and Mythos reject non-default sampling.
function rejectsSampling(modelId) {
  return /anthropic\.claude-(?:(?:sonnet|opus|haiku)-5|opus-4-[78]|fable|mythos)/.test(String(modelId || ''));
}

// Sonnet 5.5 turns thinking off with {type: 'between_tools'} ('disabled' is a 400).
function thinkingOffSetting(modelId) {
  return /anthropic\.claude-sonnet-5-5/.test(String(modelId || '')) ? { type: 'between_tools' } : null;
}

/**
 * Adjust ConverseCommand / ConverseStreamCommand input for the target model.
 * Returns a new object; the caller's object is not changed.
 */
function prepareConverseParams(params) {
  if (!params || !params.modelId) return params;
  const modelId = upgradeModelId(params.modelId);
  const out = { ...params, modelId };
  if (rejectsSampling(modelId) && out.inferenceConfig) {
    const { temperature, topP, ...rest } = out.inferenceConfig; // eslint-disable-line no-unused-vars
    out.inferenceConfig = rest;
  }
  const thinkingOff = thinkingOffSetting(modelId);
  if (thinkingOff) {
    const extra = out.additionalModelRequestFields || {};
    if (!extra.thinking) {
      out.additionalModelRequestFields = { ...extra, thinking: thinkingOff };
    }
  }
  return out;
}

/**
 * Adjust InvokeModelCommand / InvokeModelWithResponseStreamCommand input for
 * the target model. Only Anthropic JSON bodies (with anthropic_version) are
 * changed; Nova, Titan and image models pass through untouched.
 */
function prepareInvokeParams(params) {
  if (!params || !params.modelId) return params;
  const modelId = upgradeModelId(params.modelId);
  const out = { ...params, modelId };
  if (!isClaude(modelId) || typeof out.body !== 'string') return out;
  let body;
  try {
    body = JSON.parse(out.body);
  } catch {
    return out;
  }
  if (!body || !body.anthropic_version) return out;
  if (rejectsSampling(modelId)) {
    delete body.temperature;
    delete body.top_p;
    delete body.top_k;
  }
  const thinkingOff = thinkingOffSetting(modelId);
  if (thinkingOff && !body.thinking) body.thinking = thinkingOff;
  out.body = JSON.stringify(body);
  return out;
}

/** Text of a Claude Messages response, read by block type rather than position. */
function responseText(content) {
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b && b.type === 'text').map((b) => b.text).join('');
}

module.exports = {
  DEFAULT_CLAUDE_MODEL_ID,
  RETIRED_MODEL_IDS,
  upgradeModelId,
  rejectsSampling,
  prepareConverseParams,
  prepareInvokeParams,
  responseText
};
