const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

/**
 * Everything that speaks to the physical arm.
 *
 * # Why the renderer never sends a URL
 *
 * A browser flatly refuses to let an HTTPS page call `http://192.168.4.1`, and
 * the arm cannot serve TLS. Moving the request into main removes that refusal —
 * which is the point, but it is also the danger. If main fetched whatever URL
 * the page handed it, the desktop build would be strictly *more* exposed than
 * the browser it replaced: any injected script (a dependency, a challenge
 * description, a Blockly plugin) would gain a general-purpose HTTP client
 * pointed at the user's home network, able to read router admin pages and
 * internal services and ship the replies back through the same channel.
 *
 * Main validates the configured host and port, picks the path from a fixed
 * table, and serializes the query from validated axis names and numbers.
 *
 * # What the limits mirror
 *
 * The ranges below are the firmware's, from `hcr-fw/docs/API.md`. Duplicating
 * them is deliberate: the arm rejects an out-of-range request with `422`,
 * but earlier requests in the same plan would already have moved the arm.
 */

/** Servo travel per axis, mirrored from the firmware's `AXES`. */
const AXES = {
  X: { min: 0, max: 180 },
  Y: { min: 0, max: 180 },
  Z: { min: 0, max: 180 },
  B: { min: 0, max: 180 },
  E: { min: 45, max: 100 },
}

/**
 * The AP address. The arm always answers here when you are joined to its own
 * `HCR-Gateway` network, so it is the one address that needs no discovery.
 */
const DEFAULT_ADDRESS = '192.168.4.1'
const DEFAULT_PORT = 80

/**
 * A wrong address on a live subnet does not fail fast — the SYN is dropped and
 * the OS retries for over a minute. Every request gets an explicit deadline so
 * a typo surfaces as an error while the user is still looking at the field.
 */
const REQUEST_TIMEOUT_MS = 3000

let cached

/**
 * Electron is required here rather than at module scope so the validation above
 * can be exercised by the ordinary test runner. Address parsing and range
 * checks are the parts most worth testing and the parts that need Electron
 * least; making the whole module unloadable outside the app would have put them
 * out of reach.
 */
function settingsFile() {
  const { app } = require('electron')
  return path.join(app.getPath('userData'), 'arm.json')
}

/** The stored address, or the AP default on first run or unreadable state. */
function load() {
  if (cached) {
    return cached
  }
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
    cached = parseAddress(`${raw.host}:${raw.port}`)
  } catch {
    cached = { host: DEFAULT_ADDRESS, port: DEFAULT_PORT }
  }
  return cached
}

function save(target) {
  cached = target
  try {
    fs.writeFileSync(settingsFile(), JSON.stringify(target), 'utf8')
  } catch {
    // A read-only profile should not stop the arm working for this session;
    // the address simply reverts to the default next launch.
  }
}

/** Keep .local names across launches: the hotspot may assign a new IP. */
function parseAddress(input) {
  const text = String(input ?? '').trim()
  const [, name = '', portText] = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(text) ?? []
  let host = name.toLowerCase()
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const octets = host.split('.').map(Number)
    if (octets.some((octet) => octet > 255)) {
      throw new Error(`"${host}" is not a valid IPv4 address.`)
    }
    host = octets.join('.')
  } else {
    host = host.replace(/\.$/, '')
    const validLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
    if (
      host.length > 253 ||
      !host.endsWith('.local') ||
      !host.split('.').every((label) => validLabel.test(label))
    ) {
      throw new Error(
        `Enter an IPv4 address or .local name, optionally with a port, e.g. ${DEFAULT_ADDRESS} or arm.local:80.`,
      )
    }
  }

  const port = portText === undefined ? DEFAULT_PORT : Number(portText)
  if (port < 1 || port > 65535) {
    throw new Error(`Port ${port} is outside 1–65535.`)
  }

  return { host, port }
}

/**
 * Format an angle the way the firmware's parser demands: decimal digits, at
 * most one fractional digit, never negative. Anything else comes back as
 * `400 invalid angle`.
 */
function formatAngle(axis, value) {
  const limits = AXES[axis]
  if (!limits) {
    throw new Error(`Unknown axis "${axis}". The arm has X, Y, Z, B and E.`)
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Axis ${axis} needs a finite angle, got ${value}.`)
  }
  if (value < limits.min || value > limits.max) {
    throw new Error(
      `${value}° is outside axis ${axis}, which travels ` +
        `${limits.min}–${limits.max}°.`,
    )
  }
  return (Math.round(value * 10) / 10).toFixed(1)
}

/**
 * One request, one connection.
 *
 * The firmware answers every request with `Connection: close` and handles a
 * single request per socket, so pooling would only produce sockets that are
 * already dead when reused. `agent: false` keeps Node from trying.
 */
function request(routePath) {
  const target = load()
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        host: target.host,
        port: target.port,
        family: 4,
        path: routePath,
        agent: false,
        timeout: REQUEST_TIMEOUT_MS,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      (res) => {
        res.on('error', () => reject(new Error('Arm connection closed before the reply completed.')))
        const chunks = []
        let size = 0
        res.on('data', (chunk) => {
          size += chunk.length
          // The firmware caps a whole response at 2048 bytes. Anything larger
          // is not the arm, so stop reading rather than buffer a stranger.
          if (size > 8192) {
            req.destroy()
            reject(new Error(`${target.host} sent an oversized reply; is that the arm?`))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8')
          if (res.statusCode !== 200) {
            reject(new Error(`Arm returned HTTP ${res.statusCode}.`))
            return
          }
          try {
            resolve(JSON.parse(body))
          } catch {
            reject(new Error('Arm sent a reply that is not JSON.'))
          }
        })
      },
    )
    req.on('timeout', () => {
      req.destroy()
      reject(
        new Error(
          `No answer from ${target.host}:${target.port} within ` +
            `${REQUEST_TIMEOUT_MS / 1000}s. Check the address, and that you are ` +
            'on the same network as the arm.',
        ),
      )
    })
    req.on('error', (error) => {
      if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') {
        reject(new Error(`Could not resolve ${target.host}. Try the arm's IPv4 address.`))
        return
      }
      reject(new Error(`Could not reach ${target.host}:${target.port} — ${error.message}`))
    })
  })
}

/** `GET /health` — the first half of the desktop connection check. */
async function health() {
  const body = await request('/health')
  if (body?.status !== 'ok') {
    throw new Error('Arm did not report a healthy status.')
  }
  return { runtime: String(body.runtime ?? 'unknown') }
}

/** All angle routes return the five commanded positions, even for one write. */
async function requestAngles(path) {
  const body = await request(path)
  const angles = {}
  for (const [axis, { min, max }] of Object.entries(AXES)) {
    const raw = body?.[axis] ?? body?.[axis.toLowerCase()]
    // Older gateways report decimal strings rather than JSON numbers.
    const value = typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : raw
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new Error(`Arm did not report a valid angle for ${axis}.`)
    }
    angles[axis] = value
  }
  if (body.Cmd === 0) angles.Cmd = 0
  return angles
}

function readAngles() {
  return requestAngles('/api/angles')
}

/**
 * Station status, including the address the arm holds on the upstream network.
 *
 * The firmware never returns saved passwords over HTTP, so this is safe to
 * surface; `address` is the field worth having, because it is how you stop
 * needing the arm's own access point.
 */
function readWifi() {
  return request('/api/wifi')
}

/**
 * Move one or more axes.
 *
 * Every value is re-validated and re-formatted here; the caller's numbers are
 * read but never forwarded verbatim.
 *
 * `async` so a rejected range check and a failed socket reach the caller the
 * same way. Without it, validation threw synchronously while the network failed
 * as a rejection, and a caller written as `setAngles(...).catch(...)` would
 * handle one and be killed by the other.
 */
async function setAngles(moves) {
  if (!Array.isArray(moves) || moves.length === 0) {
    throw new Error('Nothing to move.')
  }
  const targets = moves.map(({ axis, value }) => {
    const name = axisName(axis)
    return [name, formatAngle(name, value)]
  })
  const query = targets.map(([name, angle]) => `${name}=${angle}`).join('&')
  const angles = await requestAngles(`/api/angles?${query}`)
  for (const [name, target] of targets) {
    if (angles[name] !== Number(target)) {
      throw new Error(`Arm did not confirm the requested angle for ${name}.`)
    }
  }
  return angles
}

/** `POST`-free homing: the firmware accepts GET on every control route. */
function home() {
  return requestAngles('/api/home')
}

/** Set the desktop Home pose without briefly driving the gripper to 90°. */
function homeWithOpenGripper() {
  return setAngles([
    { axis: 'X', value: 90 },
    { axis: 'Y', value: 90 },
    { axis: 'Z', value: 90 },
    { axis: 'B', value: 90 },
    { axis: 'E', value: 50 }, // Vendor test opens E by 40° from 90°.
  ])
}

function axisName(axis) {
  const name = String(axis ?? '').toUpperCase()
  if (!Object.hasOwn(AXES, name)) {
    throw new Error(`Unknown axis "${axis}". The arm has X, Y, Z, B and E.`)
  }
  return name
}

module.exports = {
  AXES,
  DEFAULT_ADDRESS,
  getAddress: () => {
    const { host, port } = load()
    return port === DEFAULT_PORT ? host : `${host}:${port}`
  },
  setAddress: (input) => {
    save(parseAddress(input))
  },
  parseAddress,
  formatAngle,
  axisName,
  health,
  readAngles,
  readWifi,
  setAngles,
  home,
  homeWithOpenGripper,
}
