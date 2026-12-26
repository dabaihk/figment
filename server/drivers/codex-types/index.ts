// The parts of the Codex app-server protocol that the driver uses. Taken from what codex-cli 0.177.3 writes with
// `codex app-server generate-ts --experimental --out <dir>`, cut down to the fields that are read here. The protocol is
// marked experimental: after an update of Codex, write the types again and compare them with this file and docs/codex.md.
export const VERSION = '0.177.3'

export type ApprovalPolicy = 'untrusted' | 'on-request' | 'never'
/** What an opened thread runs under. The answer to thread/start, thread/resume and thread/fork. */
export type Opened = {
  thread: { id: string }; model: string; reasoningEffort: string | null; approvalPolicy: unknown; approvalsReviewer: string
  sandbox: { type: string; networkAccess?: boolean }; activePermissionProfile: { id: string; extends: string | null } | null
}
export type ThreadSettings = Omit<Opened, 'thread' | 'sandbox' | 'reasoningEffort'> & { sandboxPolicy: Opened['sandbox']; effort: string | null }
export type FileUpdateChange = { path: string; kind: { type: 'add' | 'delete' } | { type: 'update'; move_path: string | null }; diff: string }
export type ContentItem = { type: string; text?: string; imageUrl?: string }
export type ThreadItem = { id: string } & (
  | { type: 'userMessage'; clientId: string | null; content: { type: string; text?: string }[] }
  | { type: 'agentMessage'; text: string } | { type: 'plan'; text: string }
  | { type: 'reasoning'; summary: string[]; content: string[] }
  | { type: 'commandExecution'; command: string; cwd: string; status: string; aggregatedOutput: string | null; exitCode: number | null }
  | { type: 'fileChange'; changes: FileUpdateChange[]; status: string }
  | { type: 'dynamicToolCall'; namespace: string | null; tool: string; arguments: any; contentItems: ContentItem[] | null; success: boolean | null }
  | { type: 'mcpToolCall'; server: string; tool: string; arguments: any; status: string; result: { content: any[] } | null; error: { message: string } | null }
  | { type: 'webSearch'; query?: string } | { type: 'contextCompaction' })
export type TokenUsage = { inputTokens: number; cachedInputTokens: number; cacheWriteInputTokens: number; outputTokens: number; reasoningOutputTokens: number; totalTokens: number }
export type ThreadTokenUsage = { total: TokenUsage; last: TokenUsage; modelContextWindow: number | null }
/** Some kinds are an object with one key. */
export type TurnError = { message: string; codexErrorInfo: string | Record<string, unknown> | null; additionalDetails: string | null }
export type Turn = { id: string; status: 'completed' | 'interrupted' | 'failed' | 'inProgress'; error: TurnError | null; durationMs: number | null }
export type RateLimitWindow = { usedPercent: number; windowDurationMins: number | null; /** Seconds. */ resetsAt: number | null }
export type RateLimits = { primary: RateLimitWindow | null; secondary: RateLimitWindow | null; credits: { hasCredits: boolean; unlimited: boolean; balance: string | null } | null; planType: string | null; rateLimitReachedType: string | null; spendControlReached: boolean | null }
export type Model = { model: string; displayName: string; description: string; isDefault: boolean; hidden: boolean; defaultReasoningEffort: string; supportedReasoningEfforts: { reasoningEffort: string }[] }
export type UserQuestion = { id: string; header: string; question: string; options: { label: string; description: string }[] | null }
