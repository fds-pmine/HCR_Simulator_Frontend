import { expect, it } from 'vitest';
import { mwcDanceDefinition } from '../../src/data/challenges/mwcDance';
import { compileWorkspace } from '../../src/features/blockly/programCompiler';
import { createHeadlessWorkspace } from '../../src/features/blockly/workspaceFactory';
import { servoAnglesFromJointAngles } from '../../src/features/robot/servoMapping';
import { estimateProgramDuration } from '../../src/features/scoring/scoring';
import { SIMULATION_PLAYBACK_RATE } from '../../src/features/simulation/frameTiming';
import { runHeadless } from '../../src/features/simulation/headlessRun';
import { SimulationEngine } from '../../src/features/simulation/SimulationEngine';
import { LocalChallengeProvider } from '../../src/services/local/LocalChallengeProvider';
import { LocalScoreProvider } from '../../src/services/local/LocalScoreProvider';

it('runs all 64 MWC beats, including the original 27 gripper closures', async () => {
  const provider = new LocalChallengeProvider([mwcDanceDefinition]);
  const challenge = await provider.getChallenge(mwcDanceDefinition.id);
  const workspace = createHeadlessWorkspace(challenge);
  try {
    const compiled = compileWorkspace(workspace, challenge);
    const commands = compiled.runtimeCommands;
    expect(commands).toHaveLength(394);
    expect(commands.slice(1, 6)).toMatchObject([
      { jointId: 'gripper', angleDeg: 71 },
      { jointId: 'baseYaw', angleDeg: 83 },
      { jointId: 'shoulder', angleDeg: 79 },
      { jointId: 'elbow', angleDeg: 75 },
      { jointId: 'wrist', angleDeg: 74 },
    ]);

    const contacts: number[] = [];
    let beats = 0;
    const gripperTargets: number[] = [];
    commands.forEach((command, index) => {
      const isGripper = command.type === 'set-joint-angle' && command.jointId === 'gripper';
      if (isGripper) gripperTargets.push(command.angleDeg);
      if (!command.sourceBlockId.endsWith('-end')) return;
      beats += 1;
      if (isGripper) contacts.push(beats);
      const durationMs = estimateProgramDuration(
        commands.slice(0, index + 1),
        challenge.robotConfig.joints,
      );
      expect(Math.abs(durationMs / SIMULATION_PLAYBACK_RATE - beats * 500))
        .toBeLessThanOrEqual(25.001);
    });
    expect(beats).toBe(64);
    expect(contacts).toEqual([
      1, 3, 6, 8, 12, 15, 18, 20, 23, 26, 29, 31, 33, 34,
      36, 37, 39, 40, 43, 46, 48, 51, 54, 55, 58, 60, 63,
    ]);
    expect(gripperTargets).toEqual(Array.from({ length: 27 }, () => [71, 90]).flat());

    const engine = new SimulationEngine(challenge, new LocalScoreProvider());
    await runHeadless(engine, compiled);
    const snapshot = engine.getSnapshot();
    expect(snapshot.status).toBe('completed');
    expect(snapshot.metrics.executedCommandCount).toBe(394);
    expect(servoAnglesFromJointAngles(challenge.robotConfig, snapshot.jointAngles))
      .toEqual({ X: 90, Y: 90, Z: 90, B: 90, E: 90 });
  } finally {
    workspace.dispose();
  }
});
