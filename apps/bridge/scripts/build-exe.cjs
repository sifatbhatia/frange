// Builds one self-contained executable of the bridge (Node single-executable application).
//   node scripts/build-exe.cjs        ->  dist/frange-bridge.exe
// The Windows app ships this next to itself and starts it when the bridge address is local.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const dist = path.join(root, 'dist')
fs.mkdirSync(dist, { recursive: true })
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })

// 1. Bundle everything into one CommonJS file (import.meta.url is not available there; static.ts copes).
run('npx', ['esbuild', 'src/index.ts', '--bundle', '--platform=node', '--format=cjs', '--target=node22', '--outfile=dist/bridge.cjs', '--log-level=error'])

// 2. Node's SEA blob from that bundle.
fs.writeFileSync(path.join(dist, 'sea-config.json'), JSON.stringify({ main: 'dist/bridge.cjs', output: 'dist/sea-prep.blob', disableExperimentalSEAWarning: true }))
run('node', ['--experimental-sea-config', 'dist/sea-config.json'])

// 3. Copy node itself and inject the blob.
const exe = path.join(dist, process.platform === 'win32' ? 'frange-bridge.exe' : 'frange-bridge')
fs.copyFileSync(process.execPath, exe)

// node.exe carries Microsoft's signature; injecting the blob invalidates it, and a package containing a broken
// signature cannot be signed. Remove it first (signtool from the Windows SDK build tools, when present).
if (process.platform === 'win32') {
  const os = require('node:os')
  const nuget = path.join(os.homedir(), '.nuget', 'packages', 'microsoft.windows.sdk.buildtools')
  const tools = fs.existsSync(nuget)
    ? fs.readdirSync(nuget).sort().reverse().flatMap(v => {
        const bin = path.join(nuget, v, 'bin')
        return fs.existsSync(bin) ? fs.readdirSync(bin).map(sdk => path.join(bin, sdk, 'x64', 'signtool.exe')) : []
      })
    : []
  const signtool = process.env.SIGNTOOL || tools.find(t => fs.existsSync(t))
  if (signtool) {
    try {
      execFileSync(signtool, ['remove', '/s', exe], { stdio: 'inherit' })
    } catch {
      console.warn('could not remove the node.exe signature')
    }
  } else {
    console.warn("signtool not found: the bridge keeps node.exe's old signature (packaging may fail to sign)")
  }
}
run('npx', ['--yes', 'postject@1.0.0-alpha.6', exe, 'NODE_SEA_BLOB', 'dist/sea-prep.blob', '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'])

console.log('built', path.relative(root, exe), (fs.statSync(exe).size / 1048576).toFixed(0) + ' MB')
