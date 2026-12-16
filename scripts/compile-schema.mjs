// Compiles the author-facing schema spec with the REAL dsh-tools helpers so the
// hand-written ToolDefinition in lib/index.js uses byte-identical raw JSON Schema
// (no runtime dependency on @deepseek-ai/dsh-tools).
import {
  parameterSchemaSpecToJsonSchema,
  valueSchemaSpecToJsonSchema,
} from 'file:///C:/Users/q123q/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-tools/lib/index.js'

const parameters = {
  cwd: {
    type: 'string',
    description: 'Workspace path used to resolve the project roots. Defaults to the process working directory.',
  },
  customDirs: {
    type: 'array',
    items: { type: 'string' },
    description: 'Extra skill roots treated as rank 300 (custom), same semantics as dsh-skill-filesystem customSkillDirs.',
  },
  format: {
    type: 'string',
    enum: ['markdown', 'json'],
    description: 'markdown (default) for a readable table, json for machine-readable output.',
  },
}

const output = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string', required: true },
  },
}

console.log(JSON.stringify({
  parameters: parameterSchemaSpecToJsonSchema(parameters),
  outputSchema: valueSchemaSpecToJsonSchema(output),
}, null, 2))
