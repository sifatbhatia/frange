import { createRequire } from 'node:module'
import { isSea } from 'node:sea'
import { dirname, join } from 'node:path'

/** Native dependencies and terminal assets sit beside the packaged bridge executable. */
export const runtimeRequire = createRequire(isSea() ? join(dirname(process.execPath), 'frange-bridge.cjs') : import.meta.url)
