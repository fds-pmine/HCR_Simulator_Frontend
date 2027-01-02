import { describe, expect, it, vi } from 'vitest';
import { compileWorkspace } from '../../src/features/blockly/programCompiler';
import { createHeadlessWorkspaceForMode } from '../../src/features/blockly/workspaceFactory';
import { stageCode, stageWorkspace } from '../../src/features/blockly/stageCode';
import { runHeadless } from '../../src/features/simulation/headlessRun';
import { SimulationEngine } from '../../src/features/simulation/SimulationEngine';
import { ApiClient } from '../../src/services/http/apiClient';
import { HttpChallengeProvider } from '../../src/services/http/HttpChallengeProvider';
import { openStage } from '../../src/services/openStage';
import { LocalScoreProvider } from '../../src/services/local/LocalScoreProvider';

describe('Open Stage', () => {
  const stage = openStage();
  function compile(code: string) {
    const ws = createHeadlessWorkspaceForMode(stage, 'servo', stageWorkspace(code, stage));
    try {
      return compileWorkspace(ws, stage);
    } finally {
      ws.dispose();
    }
  }

  it('round-trips compact code, tenths, waits and nested loops through real Blockly', () => {
    const first = compile('x120.5Y75 Z17.5 B180\nR2{ E45 W100 R3{E100 E50} }');
    const text = stageCode(first.program, stage);
    expect(text).toContain('R3{');
    expect(first.executedCommandCount).toBe(20);
    expect(compile(text)).toEqual(first);
    expect(compile('W0'.repeat(500)).executedCommandCount).toBe(500);
  });

  it('rejects malformed or lossy imports before replacing blocks', () => {
    for (const code of ['', 'X120;', 'Z17', 'X90.02', 'E44', 'B181', 'E101', 'T5', 'W50',
      'W5100', 'R0{X90}', 'R2{}', 'R2{Y90', 'R2{X90}}', 'R20{R20{W0X90}}', 'W0'.repeat(501),
      'R1{'.repeat(1000), 'alert(1)', '<script>', 'X90\nW-100']) {
      expect(() => stageWorkspace(code, stage), code.slice(0, 40)).toThrow();
    }
  });

  it('only the explicit stage runs through the haircut volume without scoring', async () => {
    const program = compile('Y78 Z70 B76 X120 E100');
    const engine = new SimulationEngine(stage, 'open-stage');
    await runHeadless(engine, program);
    expect(engine.getSnapshot()).toMatchObject({ status: 'completed', jointAngles: { baseYaw: 120, gripper: 100 } });
    expect(engine.getSnapshot().scoreResult).toBeUndefined();
    expect(engine.getSnapshot().hairVoxels.size).toBe(0);
    engine.reset();
    expect(engine.getSnapshot().jointAngles.gripper).toBe(50);
    const scored = new SimulationEngine(stage, new LocalScoreProvider());
    await runHeadless(scored, program);
    expect(scored.getSnapshot().errorMessage).toMatch(/contact the head/);
  });

  it('opens immediately without an API request on desktop or in an offline tab', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const provider = new HttpChallengeProvider(new ApiClient({ baseUrl: 'https://example.org', fetchImpl }));
    try {
      vi.stubGlobal('hcrApp', { available: true });
      await expect(provider.getOpenStage()).resolves.toEqual(stage);
      vi.stubGlobal('hcrApp', undefined);
      vi.stubGlobal('navigator', { onLine: false });
      await expect(provider.getOpenStage()).resolves.toEqual(stage);
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('falls back on older servers but rejects invalid profiles', async () => {
    const provider = (response: Response) => new HttpChallengeProvider(new ApiClient({
      baseUrl: 'https://example.org', fetchImpl: async () => response,
    }));
    expect(await provider(new Response(null, { status: 404 })).getOpenStage()).toEqual(stage);
    await expect(provider(Response.json({ version: 1, robotConfig: {} })).getOpenStage()).rejects.toThrow();
  });
});
