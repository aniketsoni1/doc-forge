export type {
  DocFormat,
  DocTone,
  DocLength,
  DocSpec,
  DocMeta,
  DocResult,
  Capability,
  GeneratorFeatures,
  GenerateOptions,
  Generator
} from './types';

export type { ToolAction, ToolDescriptor } from './permissions';
export {
  WRITE_FILE_TOOL,
  OVERWRITE_FILE_TOOL,
  AI_GENERATE_TOOL,
  BUILTIN_TOOLS
} from './permissions';

export {
  DocForgeError,
  GeneratorUnavailableError,
  DocValidationError,
  ProviderError,
  providerCodeFromStatus,
  classifyHttpFailure,
  isAbortError,
  toProviderError
} from './errors';
export type { HttpFailure, ProviderErrorCode, ProviderErrorOptions } from './errors';

export { documentPrompt, isFenced, stripWrappingFence } from './prompt';

export { redactSecrets, redactKnownSecret, containsSecret, findCredentials } from './redact';
export type { CredentialKind } from './redact';

export {
  DEFAULT_MODELS,
  chooseModel,
  defaultModelFor,
  keyMismatch,
  looksLikeKey,
  providerLabel,
  providerOfKey,
  providerOfModel
} from './models';
export type { ModelChoice, ModelProvider } from './models';

export {
  docFormatSchema,
  docToneSchema,
  docLengthSchema,
  docSpecInputSchema,
  docResultSchema,
  parseDocSpec,
  safeParseDocSpec
} from './schema';
export type { DocSpecInput } from './schema';
