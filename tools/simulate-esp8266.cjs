const http = require('node:http');

const host = '127.0.0.1';
const port = 8266;
const firmwareHome = { X: 90, Y: 90, Z: 90, B: 90, E: 90, Cmd: 0 };
const limits = { X: [0, 180], Y: [0, 180], Z: [0, 180], B: [0, 180], E: [45, 100] };
const angleSyntax = /^\+?[0-9]+(?:\.[0-9]?)?$/;

function reply(res, status, body) {
  const text = typeof body === 'string';
  res.writeHead(status, {
    'Content-Type': text ? 'text/plain; charset=utf-8' : 'application/json',
    Connection: 'close',
  });
  res.end(text ? body : JSON.stringify(body));
}

// shortcut: desktop HTTP routes only; use a physical board for timing, Wi-Fi and servo motion.
function createEsp8266Handler() {
  let angles = { ...firmwareHome };

  return (req, res) => {
    const target = req.url;
    const queryStart = target.indexOf('?');
    const path = queryStart === -1 ? target : target.slice(0, queryStart);

    if (path === '/health' && req.method === 'GET') {
      return reply(res, 200, { status: 'ok', runtime: 'esp8266-http-simulator' });
    }
    if (path === '/api/wifi' && req.method === 'GET') {
      return reply(res, 200, { station: 'idle', persistent: false, saved: [] });
    }
    if (path !== '/api/home' && path !== '/api/angles') {
      return reply(res, 404, 'not found\n');
    }
    if (req.method !== 'GET' && req.method !== 'POST') {
      return reply(res, 405, 'method not allowed\n');
    }
    if (path === '/api/home') {
      angles = { ...firmwareHome };
      return reply(res, 200, angles);
    }
    if (queryStart === -1) return reply(res, 200, angles);

    const updates = {};
    for (const pair of target.slice(queryStart + 1).split(/[&;]/)) {
      const separator = pair.indexOf('=');
      if (separator === -1) continue;
      const axis = pair.slice(0, separator).toUpperCase();
      if (!Object.hasOwn(limits, axis) || Object.hasOwn(updates, axis)) continue;

      const rawAngle = pair.slice(separator + 1);
      const value = Number(rawAngle);
      if (!angleSyntax.test(rawAngle) || value > 3276.7) {
        return reply(res, 400, 'invalid angle\n');
      }
      updates[axis] = value;
    }
    // The gateway parses every known angle before checking travel limits.
    for (const [axis, value] of Object.entries(updates)) {
      const [min, max] = limits[axis];
      if (value < min || value > max) {
        return reply(res, 422, 'angle outside axis limits\n');
      }
    }
    Object.assign(angles, updates);
    return reply(res, 200, angles);
  };
}

if (require.main === module) {
  http.createServer(createEsp8266Handler()).listen(port, host, () => {
    console.log(`ESP8266 HTTP simulator: http://${host}:${port}`);
  });
}

module.exports = { createEsp8266Handler };
