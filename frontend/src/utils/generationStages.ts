const GENERATION_PROGRESS_STAGES = new Set([
  'memory_recall',
  'agent_start',
  'tool_start',
  'tool_end',
  'drafting',
  'critic_start',
  'critic_result',
  'revision',
  'assembling',
  'editing',
  'fallback',
])

export function isGenerationProgressStage(stage: string): boolean {
  return GENERATION_PROGRESS_STAGES.has(stage)
}
