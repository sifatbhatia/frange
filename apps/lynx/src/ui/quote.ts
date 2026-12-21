/** Blockquote formatting for the Quote message action: every line prefixed, draft preserved. */
export function quoteText(text: string): string {
  return text.split('\n').map(line => `> ${line}`).join('\n') + '\n'
}
