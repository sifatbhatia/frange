const motion = matchMedia('(prefers-reduced-motion: no-preference)')

// The thread picker is a local illustration. It never reads the visitor's bridge.
const examples = {
  build: {
    agent: 'Devin',
    prompt: 'Why does the Android build only fail on CI?',
    activity: 'Compared two builds',
    command: 'git diff HEAD~1 -- .github/workflows/android.yml',
    reply: 'The build on your PC reused an old copy of the interface. The clean runner had nothing to copy.',
    changes: ['Built the interface before packaging', 'Checked the APK for the new bundle'],
  },
  sounds: {
    agent: 'Hermes',
    prompt: 'Could the notification feel a little quieter?',
    activity: 'Read the sound settings',
    command: 'Read notification settings and playback levels',
    reply: 'I\u2019d let the first note fade sooner and save the second for when you need to decide something.',
    changes: ['Two notes for approvals', 'One for a finished reply', 'Silence while you\u2019re reading the chat'],
  },
  devin: {
    agent: 'Devin',
    prompt: 'Can you check the fix for the jumpy conversation?',
    activity: 'Ran the scroll test',
    command: 'Opened a 200-message thread and streamed a code block',
    reply: 'The reply grows without moving the line you are reading.',
    changes: ['New text stays below you as you scroll up', 'Jump to latest follows the reply again'],
  },
  opencode: {
    agent: 'OpenCode',
    prompt: 'What makes the model picker slow to open?',
    activity: 'Traced the first request',
    command: 'Inspected the model catalog and refresh path',
    reply: 'The picker waits for every provider, even when it already has a list. I\u2019d change the order:',
    changes: ['Show the last catalog immediately', 'Refresh in the background without moving your selection'],
  },
  freebuff: {
    agent: 'Freebuff',
    prompt: 'Where did we leave off in the terminal?',
    activity: 'Resumed terminal output',
    command: 'npm run build',
    reply: 'The build finished while you were away. The same terminal is still open.',
    changes: ['Type checks passed', 'Static site ready to preview'],
  },
}

function setupDemo(demo) {
  const threads = [...demo.querySelectorAll('[data-thread]')]
  const agent = demo.querySelector('#agent')
  const initialAgent = agent.textContent
  const first = demo.querySelector('.sample')
  const panels = threads.map(button => {
    if (button.dataset.thread === 'release') return first
    const thread = examples[button.dataset.thread]
    const panel = first.cloneNode(true)
    panel.inert = true
    panel.querySelector('.prompt').textContent = thread.prompt
    panel.querySelector('summary span').textContent = thread.activity
    panel.querySelector('code').textContent = thread.command
    panel.querySelector('.reply').textContent = thread.reply
    panel.querySelector('.changes').replaceChildren(...thread.changes.map(text => {
      const line = document.createElement('li')
      line.textContent = text
      return line
    }))
    first.parentElement.append(panel)
    return panel
  })

  let current = 0
  const replay = demo.querySelector('.replay')
  let intro
  function play(active) {
    intro?.disconnect()
    panels[current].classList.toggle('playing', active)
    replay.querySelector('span').textContent = active ? 'Finish' : 'Replay'
    replay.setAttribute('aria-label', active ? 'Finish sample reply' : 'Replay sample reply')
    replay.querySelector('path').setAttribute('d', active ? 'M6 6H18V18H6Z' : 'M7 5 19 12 7 19Z')
  }
  // Keep the real text and the tallest sample in flow throughout playback.
  replay.addEventListener('click', () => play(!panels[current].classList.contains('playing')))
  demo.addEventListener('animationend', event => {
    if (event.animationName === 'answer' && event.target === panels[current].querySelector('li:last-child')) play(false)
  })
  demo.addEventListener('click', event => {
    if (event.target.closest('summary')) play(false)
  })
  motion.addEventListener('change', () => play(false))
  if (motion.matches && 'IntersectionObserver' in window) {
    intro = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && entry.intersectionRatio >= .45) play(true)
    }, { threshold: .45 })
    intro.observe(demo)
  }
  function show(index) {
    play(false)
    panels[current].querySelector('details').open = false
    panels[current].inert = true
    threads[current].setAttribute('aria-pressed', 'false')
    current = (index + threads.length) % threads.length
    panels[current].inert = false
    threads[current].setAttribute('aria-pressed', 'true')
    agent.textContent = examples[threads[current].dataset.thread]?.agent ?? initialAgent
  }
  threads.forEach((button, i) => button.addEventListener('click', () => show(i)))
  demo.querySelectorAll('[data-step]').forEach(button => {
    button.addEventListener('click', () => show(current + Number(button.dataset.step)))
  })
  // Change the viewport, not the thread. Expanded tools and replay progress survive.
  const view = demo.querySelector('.switch-view')
  view.addEventListener('click', () => {
    const phone = demo.classList.toggle('phone')
    view.querySelector('span').textContent = phone ? 'Desktop view' : 'Phone view'
    view.querySelector('use').setAttribute('href', `/assets/icons.svg#${phone ? 'panel' : 'phone'}`)
  })
  demo.querySelector('.rail').hidden = false
  demo.querySelector('.pager').hidden = false
}

const demo = document.querySelector('.demo')
if (demo) setupDemo(demo)

// Advance only visible time, so the waves never catch up after a pause.
const canvas = document.querySelector('.fringes')
const ctx = canvas.getContext('2d')
const control = document.querySelector('.wave-control')
let paused = false
let inView = false
let elapsed = 0
let lastFrame = null
let frame
let greeting = 0
let target = 0
let width, height, span

function sizeField() {
  width = canvas.clientWidth
  height = canvas.clientHeight
  // Cap the animated backing store on high-density laptop screens.
  const scale = Math.min(devicePixelRatio, 1.25)
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  const headline = parseFloat(getComputedStyle(document.querySelector('h1')).fontSize)
  span = width <= 780 ? width * .35 : width / 2 - (headline * 3.36 + 16)
  draw()
}

function draw() {
  ctx.clearRect(0, 0, width, height)
  if (span <= 0) return
  const small = width <= 780
  const amplitude = small ? 56 : Math.min(230, height * .34, span * .62)
  const mid = height * (small ? .20 : .46)
  const steps = Math.min(80, Math.ceil(span / 3))
  // The specks ride the same strands on every frame instead of flickering.
  let seed = 189
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (const side of [1, -1]) {
    ctx.save()
    if (side === -1) {
      ctx.translate(width, 0)
      ctx.scale(-1, 1)
    }
    const ink = ctx.createLinearGradient(0, 0, span, 0)
    ink.addColorStop(0, '#8db8e883')
    ink.addColorStop(.33, '#a5c8eece')
    ink.addColorStop(.65, '#8db8e880')
    ink.addColorStop(1, '#8db8e800')
    ctx.lineWidth = .75
    ctx.strokeStyle = ink
    ctx.fillStyle = ink
    // Offset the two frequencies to move the crossings without moving the type.
    const phase = .72 * Math.sin(elapsed * .57 + side * .28) + greeting
    const bend = .56 * Math.sin(elapsed * .39 - side * .35) - greeting * .5
    const count = small ? 32 : 56
    for (let i = 0; i <= count; i++) {
      const f = i / count
      const angle = f * 2.65 + side * .36 + phase
      const offset = Math.sin(angle) * .17
      ctx.globalAlpha = (.26 + .54 * Math.sin(f * Math.PI)) * (small ? .68 : 1)
      ctx.beginPath()
      for (let step = 0; step <= steps; step++) {
        const t = step / steps
        const x = t * span
        const main = Math.sin(t * 6.5 - 1.65 + angle * .77)
        const fold = Math.cos(t * 5.1 + f * 4 + side * .65 + bend)
        const wave = (.86 * main + .42 * fold + offset) * (1 - t ** 1.8)
        const y = mid + amplitude * side * wave + (small ? t * -35 : (t - .5) * 15)
        ctx.lineTo(x, y)
        if (random() < .05) {
          const size = random() * 1.3 + .35
          const scatter = random() ** 2 * amplitude * .58
          ctx.fillRect(x, y + (random() - .5) * scatter * 2, size, size)
        }
      }
      ctx.stroke()
    }
    ctx.restore()
  }
}

function animate(now) {
  if (lastFrame === null) lastFrame = now
  const delta = now - lastFrame
  if (delta >= 32) {
    lastFrame = now
    const seconds = Math.min(delta, 80) / 1000
    if (control) elapsed += seconds
    greeting += (target - greeting) * (1 - Math.exp(-seconds * 12))
    if (Math.abs(target - greeting) < .002) greeting = target
    draw()
  }
  if (control || greeting !== target) frame = requestAnimationFrame(animate)
}

function syncWaves() {
  cancelAnimationFrame(frame)
  lastFrame = null
  if (control) control.hidden = !motion.matches
  if (!motion.matches || paused || !inView || document.hidden) return
  if (control || greeting !== target) frame = requestAnimationFrame(animate)
}

if (ctx) {
  new ResizeObserver(sizeField).observe(canvas)
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting
    syncWaves()
  }).observe(canvas)
  document.addEventListener('visibilitychange', syncWaves)
  motion.addEventListener('change', syncWaves)
  control?.addEventListener('click', () => {
    paused = !paused
    control.title = paused ? 'Play waves' : 'Pause waves'
    control.setAttribute('aria-label', control.title)
    control.querySelector('path').setAttribute('d', paused ? 'M8 5l11 7-11 7Z' : 'M9 6v12m6-12v12')
    syncWaves()
  })
}
const face = document.querySelector('.face')
const greetings = [face.textContent, ')( \\^o^/ )(', ')( \u2727\u1d17\u2727 )(', ')( ^_^ )(', ')( \u2022\u203f\u2022 )(']
let wave = 0
face.addEventListener('click', () => {
  wave = (wave + 1) % greetings.length
  face.textContent = greetings[wave]
  if (ctx && motion.matches && !paused) {
    target = [0, .55, -.36, .38, -.55][wave]
    syncWaves()
  }
})
face.disabled = false
face.title = face.getAttribute('aria-label')

// A single thread runs out from the last link.
const horizon = document.querySelector('.handoff canvas')
if (horizon) {
  const pen = horizon.getContext('2d')
  new ResizeObserver(() => {
    if (!pen) return
    const { clientWidth: width, clientHeight: height } = horizon
    const scale = Math.min(devicePixelRatio, 2)
    horizon.width = width * scale
    horizon.height = height * scale
    pen.scale(scale, scale)
    const ink = pen.createLinearGradient(0, 0, width, 0)
    ink.addColorStop(0, '#8db8e800')
    ink.addColorStop(.45, '#8db8e889')
    ink.addColorStop(.8, '#8db8e860')
    ink.addColorStop(1, '#8db8e800')
    pen.strokeStyle = ink
    pen.lineWidth = .75
    for (let n = 0; n < 32; n++) {
      pen.beginPath()
      for (let x = 0; x <= width; x += 2) {
        const t = x / width
        const wave = Math.sin(12 * t + n * .085) * Math.sin(Math.PI * t) ** 2
        pen.lineTo(x, height * (.5 + .44 * wave))
      }
      pen.stroke()
    }
  }).observe(horizon)
}
