/**
 * Vendored from NousResearch/hermes-agent `apps/shared` (MIT license, see LICENSE-upstream).
 * The wire contract is generated from the Python gateway (`tui_gateway/contracts/`);
 * `gateway-contract.generated.ts` is the TypeScript rendering of the canonical protocol.
 */
export * from './gateway-events.js'
export type {
  SessionInfo,
  SlashCategory,
  GatewaySkin,
  CanonicalSharedPrompt,
  CanonicalApprovalPrompt,
  CanonicalClarifyPrompt,
  CanonicalGatewayEventMap,
  AnyGatewayEventMap,
  AnyGatewayEventName,
  AnyGatewayEvent,
  GatewayCompletionItem,
  CommandsCatalogResponse,
  CompletionResponse,
  SlashExecResponse,
  ConfigDisplayConfig,
  ConfigVoiceConfig,
  ConfigApprovalsConfig,
  ConfigFullResponse,
  ConfigMtimeResponse,
} from './gateway-types.js'
export * from './json-rpc-channel.js'
export * from './gateway-canonical.js'
export { isDefinitiveSessionMutationRejection, randomUuid } from './session-http-mutations.js'
export { CircularBuffer } from './circular-buffer.js'
export { reconnectBackoffDelayMs } from './reconnect-backoff.js'
