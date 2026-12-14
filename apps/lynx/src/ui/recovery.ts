// Decides what a dead run stream means. Once the bridge accepted the run
// (RUN_STARTED), the turn lives server-side: a dropped connection or premature
// EOF is a transport loss, not a failed turn, so the UI rehydrates from history
// and keeps watching instead of failing. Before acceptance — or when the bridge
// itself answered with an HTTP error — the send was rejected and stays terminal.
export function runStreamOutcome(accepted: boolean, error: unknown): 'recover' | 'fail' {
  const status = (error as { status?: unknown } | null)?.status
  if (typeof status === 'number') return 'fail'
  return accepted ? 'recover' : 'fail'
}
