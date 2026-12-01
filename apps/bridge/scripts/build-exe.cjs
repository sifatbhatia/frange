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
run('npx', ['--yes', 'postject@1.0.0-alpha.6', exe, 'NODE_SEA_BLOB', 'dist/sea-prep.blob', '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'])

console.log('built', path.relative(root, exe), (fs.statSync(exe).size / 1048576).toFixed(0) + ' MB')
