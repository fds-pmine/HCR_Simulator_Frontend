import { beforeAll, describe, expect, it } from 'vitest';
import {
  ARM_HOME_SETTLE_MS,
  buildArmPlan,
} from '../../src/features/robot/armBridge';
import { DEFAULT_CHALLENGE_ID } from '../../src/data/challenges/defaultChallenge';
import { LocalChallengeProvider } from '../../src/services/local/LocalChallengeProvider';
import type { Challenge } from '../../src/types/domain';
import type { RobotCommand } from '../../src/features/blockly/programTypes';
import { computeRobotPose, createInitialJointAngles } from '../../src/features/robot/kinematics';
import { findRobotHeadCollision } from '../../src/features/robot/headCollision';
import { servoJoints } from '../../src/features/robot/servoMapping';

/**
 * `electron/arm.cjs` runs in Electron's main process, but everything asserted
 * below is pure validation that never touches the Electron API — the module
 * requires it lazily, precisely so these checks stay reachable from here.
 */
import * as arm from '../../electron/arm.cjs';
import * as sequencer from '../../electron/sequencer.cjs';
import { MAX_RUNTIME_COMMANDS } from '../../src/features/blockly/programCompiler';

let challenge: Challenge;

beforeAll(async () => {
  challenge = await new LocalChallengeProvider().getChallenge(DEFAULT_CHALLENGE_ID);
});

describe('arm address validation', () => {
  it('accepts the access point address and private ranges', () => {
    expect(arm.parseAddress('192.168.4.1')).toEqual({ host: '192.168.4.1', port: 80 });
    expect(arm.parseAddress('10.0.0.7:8080')).toEqual({ host: '10.0.0.7', port: 8080 });
    expect(arm.parseAddress('172.20.1.5')).toEqual({ host: '172.20.1.5', port: 80 });
    expect(arm.parseAddress('169.254.9.9')).toEqual({ host: '169.254.9.9', port: 80 });
    expect(arm.parseAddress('127.0.0.1')).toEqual({ host: '127.0.0.1', port: 80 });
  });

  it('accepts IPv4 outside private ranges and .local names with an optional port', () => {
    expect(arm.parseAddress('203.0.113.5:8080')).toEqual({ host: '203.0.113.5', port: 8080 });
    expect(arm.parseAddress('arm.local')).toEqual({ host: 'arm.local', port: 80 });
    expect(arm.parseAddress(' HCR-Gateway.LOCAL.:8266 ')).toEqual({ host: 'hcr-gateway.local', port: 8266 });
  });

  it.each([
    'example.com', '.local', 'arm..local', 'arm.local.example', 'arm-.local',
    '-arm.local', `${'a'.repeat(64)}.local`, 'http://arm.local', 'arm.local/path',
    'arm.local:0', 'arm.local:65536', 'arm.local?x=20', 'user@arm.local',
  ])('rejects an invalid arm address: %s', (address) => {
    expect(() => arm.parseAddress(address)).toThrow();
  });

  it('refuses anything that could smuggle a path or another host', () => {
    expect(() => arm.parseAddress('192.168.4.1/../admin')).toThrow(/IPv4 address/);
    expect(() => arm.parseAddress('192.168.4.1@evil.test')).toThrow(/IPv4 address/);
    expect(() => arm.parseAddress('192.168.4.1:80/api/angles?X=0')).toThrow(/IPv4 address/);
    expect(() => arm.parseAddress('999.1.1.1')).toThrow(/valid IPv4/);
  });
});

describe('arm angle formatting', () => {
  it('emits the one-fractional-digit form the firmware parses', () => {
    expect(arm.formatAngle('X', 90)).toBe('90.0');
    expect(arm.formatAngle('X', 162.5)).toBe('162.5');
    expect(arm.formatAngle('X', 162.54)).toBe('162.5');
  });

  it('enforces each axis range, including the gripper', () => {
    expect(() => arm.formatAngle('X', 181)).toThrow(/travels 0–180/);
    expect(() => arm.formatAngle('X', -1)).toThrow(/travels 0–180/);
    expect(() => arm.formatAngle('E', 44)).toThrow(/travels 45–100/);
    expect(() => arm.formatAngle('E', 44.99)).toThrow(/travels 45–100/);
    expect(arm.formatAngle('E', 100)).toBe('100.0');
  });

  it('rejects unknown axes and non-numbers', () => {
    expect(() => arm.axisName('T')).toThrow(/Unknown axis/);
    expect(() => arm.formatAngle('X', Number.NaN)).toThrow(/finite angle/);
  });

  it('accepts axis letters case-insensitively, as the firmware does', () => {
    expect(arm.axisName('x')).toBe('X');
    expect(arm.axisName('b')).toBe('B');
  });
});

describe('buildArmPlan', () => {
  const move = (jointId: string, angleDeg: number): RobotCommand => ({
    type: 'set-joint-angle',
    jointId,
    angleDeg,
    sourceBlockId: `block-${jointId}-${angleDeg}`,
  });

  it('starts at desktop Home with no extra staging moves', () => {
    const plan = buildArmPlan(challenge, []);
    expect(servoJoints(challenge.robotConfig).map(j => j.initialAngleDeg))
      .toEqual([90, 90, 90, 90, 50]);
    expect(plan.steps[0]).toEqual({
      type: 'home',
      durationMs: ARM_HOME_SETTLE_MS,
    });
    expect(plan.steps).toHaveLength(1);
  });

  it('derives each move duration from the joint speed', () => {
    const joint = challenge.robotConfig.joints.find((entry) => entry.id === 'baseYaw');
    if (!joint?.servo) {
      throw new Error('baseYaw should be servo-mapped.');
    }
    const target = joint.initialAngleDeg + 30;
    const plan = buildArmPlan(challenge, [move('baseYaw', target)]);
    const last = plan.steps.at(-1);
    expect(last).toMatchObject({ type: 'move', axis: joint.servo.axis, value: target });
    expect(last?.durationMs).toBe(Math.round((30 / joint.speedDegPerSec) * 1000));
  });

  it('commands the five firmware axes and times E from the open pose', () => {
    const plan = buildArmPlan(challenge, [
      move('baseYaw', 100), move('shoulder', 91), move('elbow', 92),
      move('wrist', 93), move('gripper', 80),
    ]);
    expect(plan.steps.slice(1)).toMatchObject([
      { axis: 'X', value: 100 }, { axis: 'Y', value: 91 },
      { axis: 'Z', value: 92 }, { axis: 'B', value: 93 },
      { axis: 'E', value: 80, durationMs: 500 },
    ]);
    expect(() => buildArmPlan(challenge, [move('gripper', 100.1)])).toThrow(/range/);
    expect(() => buildArmPlan(challenge, [move('gripper', 100.01)])).toThrow(/range/);
  });

  it('refuses the entire plan when a joint has no servo', () => {
    const plan = buildArmPlan(challenge, [
      move('baseYaw', 100),
      move('shoulderRoll', 10),
    ]);
    expect(plan.unsupported).toEqual([
      { jointId: 'shoulderRoll', name: expect.any(String) },
    ]);
    expect(plan.steps).toEqual([]);
  });

  it('refuses an unknown joint instead of silently running a partial program', () => {
    const plan = buildArmPlan(challenge, [move('missing-joint', 90)]);
    expect(plan.unsupported).toEqual([
      { jointId: 'missing-joint', name: 'missing-joint' },
    ]);
    expect(plan.steps).toEqual([]);
  });

  it('refuses the unsafe simulator fixture before sending even Home', () => {
    const plan = buildArmPlan(challenge, [
      move('shoulder', 70),
      move('elbow', 65),
      move('wrist', 140),
      move('baseYaw', 111),
    ]);
    expect(plan.steps).toEqual([]);
    expect(plan.collision).toMatchObject({ jointId: 'baseYaw' });
  });

  it('still rejects unsupported axes and invalid angles with an empty workspace', () => {
    expect(buildArmPlan(challenge, [move('baseYaw', 100), move('shoulderRoll', 10)], 'empty-stage').steps).toEqual([]);
    expect(() => buildArmPlan(challenge, [move('gripper', 101)], 'empty-stage')).toThrow(/range/);
    expect(() => buildArmPlan(challenge, [move('wrist', NaN)], 'empty-stage')).toThrow(/angle/i);
  });

  it('checks and emits the exact tenth-degree values the firmware receives', () => {
    const plan = buildArmPlan(challenge, [move('baseYaw', 100.04), move('gripper', 82.55)]);
    expect(plan.steps[1]).toMatchObject({ type: 'move', value: 100 });
    expect(plan.steps[2]).toMatchObject({ type: 'move', value: Number(arm.formatAngle('E', 82.55)) });
  });

  it('rejects a swept collision even when the final pose is safe', () => {
    const extended = structuredClone(challenge);
    const base = extended.robotConfig.joints.find((joint) => joint.id === 'baseYaw');
    if (!base) throw new Error('Missing baseYaw fixture.');
    base.maxAngleDeg = 180;
    const angles = {
      ...createInitialJointAngles(extended.robotConfig),
      shoulder: 70, elbow: 65, wrist: 140, baseYaw: 180,
    };
    expect(findRobotHeadCollision(
      computeRobotPose(extended.robotConfig, angles),
      extended.voxelConfig,
      extended.robotConfig.geometry,
    )).toBeUndefined();
    const plan = buildArmPlan(extended, [
      move('shoulder', 70), move('elbow', 65), move('wrist', 140), move('baseYaw', 180),
    ]);
    expect(plan.steps).toEqual([]);
    expect(plan.collision).toMatchObject({ jointId: 'baseYaw' });
  });

  it('rejects a colliding Home before building a runnable plan', () => {
    const invalid = structuredClone(challenge);
    invalid.voxelConfig.headCenter = computeRobotPose(
      challenge.robotConfig, createInitialJointAngles(challenge.robotConfig),
    ).endEffector;
    expect(() => buildArmPlan(invalid, [])).toThrow(/Home collides.*Nothing was sent/);
  });

  it('passes waits through unchanged', () => {
    const plan = buildArmPlan(challenge, [
      { type: 'wait', durationMs: 250, sourceBlockId: 'w1' },
    ]);
    expect(plan.steps.at(-1)).toEqual({ type: 'wait', durationMs: 250 });
  });

  it('produces a Home step accepted by the Electron main-process sequencer', () => {
    expect(sequencer.validatePlan([
      { type: 'home', durationMs: ARM_HOME_SETTLE_MS },
    ])).toEqual([
      { type: 'home', durationMs: ARM_HOME_SETTLE_MS },
    ]);
  });

  it('refuses an Electron plan that bypasses Home', () => {
    expect(() => sequencer.validatePlan([
      { type: 'move', axis: 'X', value: 90, durationMs: 0 },
    ])).toThrow(/must begin with Home/);
  });

});

/**
 * The two places a simulator-legal program could still be refused by hardware.
 *
 * Both failures land in the worst possible place: `sequencer.validatePlan` runs
 * before anything is sent, so the run is refused whole — but the *prologue* has
 * already driven the arm to the start pose by then on a previous run, and the
 * learner is told their program is broken when nothing about it is.
 */
describe('every simulator-legal program is also arm-legal', () => {
  const move = (jointId: string, angleDeg: number): RobotCommand => ({
    type: 'set-joint-angle',
    jointId,
    angleDeg,
    sourceBlockId: `block-${jointId}-${angleDeg}`,
  });

  it('keeps each joint inside the servo travel the arm actually has', () => {
    for (const joint of servoJoints(challenge.robotConfig)) {
      if (!joint.servo) continue;
      const limits = arm.AXES[joint.servo.axis];
      expect(limits, `axis ${joint.servo.axis} is missing from AXES`).toBeDefined();

      // Angles on the wire are servo degrees, so these compare directly. The
      // limits are transcribed from the vendor firmware's own `Min`/`Max`
      // arrays (`ESP8266.ino`), which is the third copy of that table — the
      // firmware, the backend's `servo_travel.rs`, and `arm.cjs`. Nothing makes
      // them agree; this is what notices when they stop.
      expect(joint.minAngleDeg).toBeGreaterThanOrEqual(limits.min);
      expect(joint.maxAngleDeg).toBeLessThanOrEqual(limits.max);
      expect(() => arm.formatAngle(joint.servo!.axis, joint.minAngleDeg)).not.toThrow();
      expect(() => arm.formatAngle(joint.servo!.axis, joint.maxAngleDeg)).not.toThrow();
    }
  });

  it('fits the longest possible program inside the sequencer step budget', () => {
    // The prologue is exactly one desktop Home, followed by compiled commands.
    const worstCase = 1 + MAX_RUNTIME_COMMANDS;

    expect(worstCase).toBeLessThanOrEqual(sequencer.MAX_STEPS);

    // Stated rather than implied: the margin is eleven steps. Raising
    // MAX_RUNTIME_COMMANDS eats into it, and
    // the symptom would be a maximal program refused as "the arm accepts at
    // most 512 steps" with nothing pointing at why.
    expect(sequencer.MAX_STEPS - worstCase).toBe(11);
  });

  it('builds a safe plan the sequencer accepts', () => {
    const commands = [move('baseYaw', 150)];

    const plan = buildArmPlan(challenge, commands);
    expect(plan.unsupported).toHaveLength(0);
    expect(plan.collision).toBeUndefined();
    expect(plan.steps).toHaveLength(2);
    expect(() => sequencer.validatePlan(plan.steps)).not.toThrow();
    // Every emitted value survives the main-process range check.
    for (const step of plan.steps) {
      if (step.type === 'move') {
        expect(() => arm.formatAngle(step.axis, step.value)).not.toThrow();
      }
    }
  });
});
