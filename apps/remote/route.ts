import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Home Screen installs are origin-bound. Persist just the public route label;
// invitations, active devices and grants still die with the helper.
export async function routeName(root: string) {
  const path = join(root, 'opentunnel-route')
  await mkdir(root, { recursive: true })
  try {
    await writeFile(path, `if-${randomBytes(10).toString('hex')}`, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const name = (await readFile(path, 'utf8')).trim()
  if (!/^if-[a-f0-9]{20}$/.test(name)) throw Error('Invalid saved route label.')
  return name
}
