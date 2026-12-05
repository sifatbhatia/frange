/**
 * terminalEnv: the terminal child inherits the bridge environment minus
 * credential-looking variables, agent config wins on top, TERM always set.
 * Run: npx tsx scripts/terminal-env.test.ts
 */
import { terminalEnv } from '../src/terminal.js'

let pass = 0, fail = 0
const t = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; console.log(`FAIL  ${name}  ${extra}`) }
}

const base = {
  PATH: 'C:\\Windows\\System32',
  HOME: '/home/u',
  APPDATA: 'C:\\Users\\u\\AppData',
  SystemRoot: 'C:\\Windows',
  OPENAI_API_KEY: 'sk-x',
  ANTHROPIC_API_KEY: 'sk-y',
  GITHUB_TOKEN: 'ghp-x',
  MY_SECRET: 's',
  DB_PASSWORD: 'p',
  PASSWD: 'p',
  AWS_CREDENTIAL_FILE: 'c',
  FRANGE_BRIDGE_DATA_DIR: '/x',
  BRIDGE_HOST: '0.0.0.0',
  BRIDGE_TOKEN: 't',
  FUSION_KEY: 'f',
  OPENROUTER_API_KEY: 'o',
  OPENROUTER_MODEL: 'm',
} as NodeJS.ProcessEnv

const env = terminalEnv(base)

t('keeps PATH/HOME/APPDATA/SystemRoot', env.PATH === base.PATH && env.HOME === base.HOME && env.APPDATA === base.APPDATA && env.SystemRoot === base.SystemRoot)
for (const name of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN', 'MY_SECRET', 'DB_PASSWORD', 'PASSWD', 'AWS_CREDENTIAL_FILE', 'FRANGE_BRIDGE_DATA_DIR', 'BRIDGE_HOST', 'BRIDGE_TOKEN', 'FUSION_KEY', 'OPENROUTER_API_KEY', 'OPENROUTER_MODEL']) {
  t(`drops ${name}`, !(name in env), env[name])
}
t('TERM is xterm-256color', env.TERM === 'xterm-256color', env.TERM)

const withDef = terminalEnv(base, { CUSTOM_AGENT_VAR: '1', PATH: 'C:\\custom' })
t('def.env wins over inherited', withDef.PATH === 'C:\\custom' && withDef.CUSTOM_AGENT_VAR === '1')
t('TERM still wins over def.env', terminalEnv(base, { TERM: 'dumb' }).TERM === 'xterm-256color')
t('def.env can pass a credential explicitly (explicit config wins)', terminalEnv(base, { SOME_API_KEY: 'explicit' }).SOME_API_KEY === 'explicit')

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
