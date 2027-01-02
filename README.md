# HCR Simulator

HCR Simulator is a browser-based 3D programming environment for a virtual five-joint robot arm. You can set absolute servo angles or, on certified practice surfaces, guide the cutter through a fixed-world 3D grid. A deterministic planner turns that path into synchronized joint motion. The cutter removes Hair Voxels on contact, while geometric constraints keep the mechanism outside the head.

> **Current status:** Servo and Cutter Grid frontend phases 0–5 are complete. Automated acceptance runs in Chrome and Edge at 1280×720 and 1920×1080.
>
> Since v0.3, the app includes a **menu, solo practice, and competitive versus play**. It can connect to the
> HCR backend in `../hcr-backend`, but it still works entirely offline when no backend is configured. See
> [Game modes](#game-modes).

> **Documentation policy:** This README is the public English entry point. The canonical specification, implementation plan, engineering notes, and acceptance criteria are maintained in English.

## Documentation

| Document | Purpose |
|---|---|
| `AGENTS.md` | Repository rules that Codex and other AI coding agents must follow |
| `docs/HCR_Simulator_SPEC_v0.3.md` | Current, self-contained product and technical specification |
| `docs/IMPLEMENTATION_PLAN.md` | Phased implementation status, module deliverables, and quality gates |
| `docs/ACCEPTANCE.md` | Automated and manual acceptance checklist |
| `docs/HCR_Simulator_SPEC_v0.2.md` | Historical specification retained only for tracing earlier decisions |

## How a run works

```text
Local Challenge Provider
        ↓
Blockly Workspace
        ↓
Program IR → Runtime Commands
        ↓
Simulation Engine → Robot Controller
        ↓                    ↓
Swept Contact          R3F Rendering
        ↓
Hair Voxel State
        ↓
Local Score Provider
        ↓
Score Breakdown / Result
```

## What is included

- React, TypeScript, Vite, React Three Fiber / Three.js, and Blockly
- One local **Neat Short Haircut** challenge: **Thick Cap Initial Hairstyle → Symmetric Neat Crop**
- A procedural five-joint robot arm, an impenetrable head, and Hair Voxels
- A `baseYaw → shoulderRoll → shoulder → elbow → wrist` rotation chain, shown as **Base Yaw**, **Shoulder Roll**, **Shoulder**, **Elbow**, and **Wrist**
- Deterministic collision handling that stops at the last safe pose, identifies the source block, and leaves the program in a recoverable error state
- An optional **Cutter Grid** language in Practice, plus five lessons covering six fixed-world directions, integer distances, Wait, Repeat, deterministic compile-time IK, and frozen C1 joint trajectories
- Run, Pause, Resume, Step, Stop, Reset, and current-block highlighting
- Voxel IoU, program efficiency, estimated execution time, and a weighted final score
- A desktop-first 3D workbench for Chrome and Edge at roughly 1280×720 or larger

## Try the simulator

1. Start the app, choose a mode, and wait for the local challenge to load.
2. In Servo mode, arrange absolute joint-angle, Wait, and Repeat blocks. In Practice, choose **Cutter Grid** to work with fixed-axis movement blocks instead.
3. Select **Run** to begin from the challenge's initial state. You can Pause, Resume, or Stop while the program is running.
4. When the simulator is idle or paused, select **Step** to complete one atomic command.
5. Use the Inspector on the right to check joint angles, end-effector position, voxel counts, command metrics, and scores. Important events appear in the log below the workspace.
6. Select **Reset** to restore the simulation without clearing the Blockly program. You can toggle the **Target Hairstyle Preview** separately.

## Game modes

The opening menu leads to Tutorial, Lessons, Solo Practice, Versus, and Open Stage.

**Open Stage** starts with an empty workspace and a five-axis arm. Build with Servo Angles
blocks or open **Copy / paste code** and try `X120 Y80 Z90 B95 R2{E85 W200 E50}`.
Choose **Load blocks**, then **Run**. `W200` waits 200 ms; `R2{…}` repeats twice.
Open the dialog again to edit or copy the program before leaving. If clipboard access is
unavailable, use Ctrl/⌘+C or Ctrl/⌘+V in the text box.

The stage preview runs locally without a head, haircut scores, submissions or research
events. The installed desktop app opens **Start offline** using its bundled profile,
even when connected only to the arm's Wi-Fi hotspot. No Internet connection is needed.
The web app must be loaded first; it uses the bundled profile when the tab is offline.

In the **desktop app**, open **ARM**, save the device's IPv4 address or `.local` name,
then choose **Connect** to read all five angles. Loading code, Test and Run only affect
the preview. **Send to ARM** uses standard desktop speeds and limits and checks the
entire program before starting at Home. By default it checks for a head model.
If the physical arm's reach is clear of people, head models and obstacles, select
**Empty workspace** to match the stage. Reconnecting restores the head check.
The browser has no ARM dock.

**Solo Practice** is an untimed workbench. It asks which editor before it starts, because a session
measures one of them and cannot change halfway; finish one and you can start another in the other editor.
Cutter Grid needs a challenge with a certified profile — offline every item has one, and online the server
serves only the items it can plan.

The **Lessons** section contains eight Servo challenges and five Cutter Grid lessons on fixed axes, distance, Repeat, swept overcuts, and blocked nodes.

**Versus Round** gives everyone in the room the *same* challenge at the *same* time, with one fixed submission
window. The closest result to the target wins. Other players' scores and standings stay hidden until the
round closes; Test and the Inspector show your own local preview score. You can submit more than once.
Only your best attempt counts; the server determines the official result.
The complete rules and their rationale are in
[`../hcr-backend/docs/06-MULTIPLAYER.md`](../hcr-backend/docs/06-MULTIPLAYER.md).

The machine that opened the room starts the round and opens the next one; everybody else waits, so twenty
people cannot race each other into a round or wipe a scoreboard the room is still reading. Starting counts
the room in — three seconds against the server's clock — so every screen begins together instead of on its
own poll.

A round is played in one editor, chosen when the room opens. Servo Angles is the default; Cutter Grid works
both offline and online. Offline the browser plans and scores the route. Online the entry is the route
alone — no trajectory travels with it — and the server plans it with its own certified profile and scores
what its planner did ([`../hcr-backend/docs/08-CUTTER-GRID.md`](../hcr-backend/docs/08-CUTTER-GRID.md) §0).
Either way the round needs a challenge with a certified profile, and a room that cannot be planned is
refused when it is opened rather than at the starting gun.

Rounds accumulate into a points table across the sitting, and **End the session** on the scoreboard closes it
by crowning the leader of that table — the player who kept turning up and improving, which is not always the
winner of the last round.

Both modes have a **Test** button next to Run. Test uses the same engine and produces the same result without
rendering the animation, so you can iterate in milliseconds regardless of rendering speed.

### Offline versus is practice, not multiplayer

Without a backend, there is no server to replay your program. The browser scores the round locally and
scripted bots fill the opponent slots. The menu, lobby, and scoreboard all label this mode as offline
practice. It is there so `npm run dev` is enough to try the full interface. Its standings are not real
multiplayer results.

### Playing a real round

Connect the app to a backend to run a real round. The server replays each program, applies its own clock to
the deadline, and owns the final standings.

```bash
# terminal 1: the backend
cd ../hcr-backend
cargo run -p hcr --features hotaru --example serve

# terminal 2: the app
VITE_HCR_API_BASE_URL=http://localhost:18623 npm run dev
```

Open two browser profiles, host a round in one, and join from the other with the room code. The
`cargo run ... --example serve` command starts a **development** server. It has no authentication layer,
trusts the supplied player-identity header, and uses a placeholder item-signing key from the source.

### More than one machine

The `serve` example is loopback only. It binds `127.0.0.1:18623` with no override and allows exactly two
browser origins, `http://localhost:5173` and `hcr://app`, so a second laptop is refused twice over: the port
is unreachable, and a preflight from `http://<your-ip>:5173` comes back without an
`Access-Control-Allow-Origin` header. Neither failure names itself — the app reports "Could not reach the
server", and `curl` from the host machine passes because it sends no `Origin`.

Use the deployable binary instead, which reads its configuration from the environment:

```bash
# terminal 1: the backend, reachable from the network
cd ../hcr-backend
HCR_SIGNING_KEY=$(openssl rand -hex 32) \
HCR_BIND=0.0.0.0:18623 \
HCR_CORS_ORIGIN=http://<your-ip>:5173,http://localhost:5173 \
cargo run -p hcr --features hotaru --bin hcr-server

# terminal 2: build static assets, then serve them on the classroom network
VITE_HCR_API_BASE_URL=http://<your-ip>:18623 npm run build
npm run preview -- --host 0.0.0.0 --port 5173 --strictPort
```

`HCR_CORS_ORIGIN` is an exact-string allowlist, so the origin students type has to appear on it verbatim —
which is why `--strictPort` matters, and why a DHCP renewal breaks the round. Verify the preflight rather
than the plain GET, because only the preflight exercises the part that fails:

```bash
curl -si -X OPTIONS http://<your-ip>:18623/api/v1/matches \
  -H "Origin: http://<your-ip>:5173" -H 'Access-Control-Request-Method: POST' \
  | grep -i access-control-allow
```

Both an `allow-origin` naming your address and an `allow-headers` listing
`X-HCR-Player-Utc-Offset-Minutes` must come back. The frontend sends that header on every match call, so a
server built before it was allowlisted cannot open a room at all.

## Local setup and checks

Node.js 22 and npm are required. Install dependencies and start the development server:

```bash
npm install
npm run dev
```

Run the checks you need from the same directory:

```bash
npm run dev
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
npm run test:visual
npm run cutter-grid:audit
npm run cutter-grid:profile
```

Production builds are written to `dist/`. Do not commit that directory or generated test reports.

## Out of scope

The simulator does not currently cover:

- Accounts and workspace persistence.
- Real ESP or servo integration, WebSerial, or WebBluetooth.
- Generic runtime inverse kinematics outside the certified Cutter Grid planner, a full physics engine, robot self-collision, realistic hair strands, or scissor actuation.
- Dedicated mobile support or production deployment.

The optional backend and multiplayer competition are no longer non-goals. They now live in
`../hcr-backend`. The simulator itself still has no required network dependency and sends no requests unless
`VITE_HCR_API_BASE_URL` is set. MQTT has been designed and specified, but the current Versus integration
uses HTTP.
