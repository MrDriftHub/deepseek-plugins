/* Vendored Remote descriptor from DeepSeek Harness; see UPSTREAM.md. */
import { z } from 'zod'

import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'

let _deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_parameter_0$schema$value
const _deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_parameter_0$schema = () => (_deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_parameter_0$schema$value ??= z.object({
  'sessionId': z.string().readonly(),
  'seq': z.number().readonly(),
}))
let _deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_result$schema$value
const _deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_result$schema = () => (_deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_result$schema$value ??= z.union([z.object({
  'available': z.literal(false).readonly(),
}), z.object({
  'available': z.literal(true).readonly(),
  'value': z.json().readonly(),
})]))
let _deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_parameter_0_strict$schema$value
const _deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_parameter_0_strict$schema = () => (_deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_parameter_0_strict$schema$value ??= z.strictObject({
  'sessionId': z.string().readonly(),
  'seq': z.number().readonly(),
}))

export const TYPERT_REMOTE = createTypertRemoteInfo({
  package: 'dsh-plugin-ui-trajectory',
  methods: {
    'toolResults/availability': {
      service: 'sessionToolResults',
      description: 'Check whether the trajectory page is available to this Peer.',
      invocation: { kind: 'direct' },
      parameters: [],
      result: { mode: 'strict', typeSymbol: 'boolean', create: () => z.boolean(), jsonSchema: { type: 'boolean' } },
    },
    'toolResults/watch': {
      service: 'sessionToolResults',
      description: 'Observe one committed result without loading a Session or reading its history. Values disappear on count eviction or when the exact Session instance leaves the registry. A cold read stays unavailable; opening a new stream observes the current instance. Inspection does not extend a result\'s retention.',
      mode: 'stream',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'request',
          description: 'Authorized Session identity and durable result event sequence.',
          source: 'json',
          codec: {
            mode: 'strict',
            typeSymbol: 'dsh-plugin-ui-trajectory/types#SessionToolResultRequest',
            create: _deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_parameter_0$schema,
            jsonSchema: {"type":"object","properties":{"sessionId":{"type":"string"},"seq":{"type":"number"}},"required":["sessionId","seq"],"additionalProperties":true},
          },
          strictCodec: {
            mode: 'strict',
            typeSymbol: 'dsh-plugin-ui-trajectory/types#SessionToolResultRequest',
            create: _deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_parameter_0_strict$schema,
            jsonSchema: {"type":"object","properties":{"sessionId":{"type":"string"},"seq":{"type":"number"}},"required":["sessionId","seq"],"additionalProperties":false},
          },
        },
      ],
      cancellation: { parameter: 'signal' },
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-plugin-ui-trajectory/types#SessionToolResultValue',
        create: _deepseek_ai_dsh_client_ui_trajectory_toolResults_watch_result$schema,
        description: 'Current availability and changes until cancellation or service disposal.',
        jsonSchema: {"oneOf":[{"type":"object","properties":{"available":{"type":"boolean","const":false}},"required":["available"],"additionalProperties":true},{"type":"object","properties":{"available":{"type":"boolean","const":true},"value":{}},"required":["available","value"],"additionalProperties":true}]},
      },
      sourceLocation: {"file":"src/index.ts","line":106,"column":10},
    },
  },
}, z)

export default TYPERT_REMOTE
