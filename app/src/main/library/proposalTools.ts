import type { ChatModelFunctions } from 'node-llama-cpp'
import { TASK_TOOLS } from '../mcp/changes'

/**
 * The changes the assistant may propose, from the AI-app definitions (mcp/changes.ts): each call is shown to the person
 * to apply or reject, never done by itself (needsApproval is the dispatcher's, outside the model's arguments). An
 * argument left out is null, as the model's grammar writes every one.
 */
export const proposalTools: ChatModelFunctions = Object.fromEntries(TASK_TOOLS.map((t) => {
  const schema = t.inputSchema as { properties: Record<string, object>; required?: string[] }
  const properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, schema.required?.includes(k) ? v : { oneOf: [v, { type: 'null' }] }]))
  return [t.name, { description: t.description, params: { type: 'object', properties, required: Object.keys(properties) } }]
})) as ChatModelFunctions
