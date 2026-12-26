import { BLOCK_FIELDS, BLOCK_TYPES, WAIT_STEP_MS } from '../../features/blockly/blockConstants';
import { SIMULATION_PLAYBACK_RATE } from '../../features/simulation/frameTiming';
import type { ChallengeDefinition, JointConfig } from '../../types/domain';
import { defaultChallengeDefinition } from './defaultChallenge';
import type { SerializedBlock } from './starterWorkspace';

// MWC HCR_Dance/motion.py: X, Y, Z, B at the start and at each of the 64 beats.
const POSES: readonly (readonly [number, number, number, number])[] = [
  [90, 90, 90, 90],
  // Pulse
  [83, 79, 75, 74], [90, 90, 83, 98], [96, 78, 70, 76], [101, 86, 81, 98],
  [112, 98, 68, 120], [117, 106, 50, 140], [111, 98, 38, 122], [99, 109, 32, 142],
  // Sweep
  [85, 123, 42, 150], [75, 135, 58, 155], [80, 142, 74, 134], [92, 135, 80, 112],
  [106, 121, 75, 101], [120, 107, 61, 120], [128, 93, 45, 142], [132, 80, 39, 158],
  // Pivot
  [115, 72, 45, 150], [96, 70, 43, 145], [76, 74, 35, 150], [56, 82, 32, 159],
  [41, 94, 40, 140], [57, 102, 54, 119], [76, 104, 64, 98], [96, 96, 60, 92],
  // Wave
  [108, 82, 57, 109], [112, 72, 42, 130], [108, 79, 32, 149], [96, 93, 37, 152],
  [83, 107, 48, 133], [78, 117, 62, 112], [85, 107, 70, 90], [99, 94, 64, 90],
  // Snip
  [103, 85, 52, 114], [102, 92, 62, 91], [92, 82, 53, 114], [87, 91, 64, 92],
  [76, 81, 56, 115], [80, 94, 44, 139], [97, 108, 32, 125], [114, 120, 29, 147],
  // Swing
  [130, 108, 39, 155], [144, 95, 51, 141], [128, 81, 48, 125], [109, 72, 35, 147],
  [89, 80, 32, 158], [69, 94, 42, 141], [53, 107, 60, 118], [66, 119, 76, 96],
  // Rise
  [86, 128, 91, 103], [106, 128, 105, 120], [121, 116, 108, 139], [125, 102, 100, 123],
  [117, 88, 88, 101], [100, 78, 72, 124], [83, 88, 74, 145], [77, 101, 82, 125],
  // Bow
  [84, 101, 65, 106], [96, 89, 47, 116], [108, 75, 34, 128], [112, 62, 36, 130],
  [112, 62, 36, 130], [104, 73, 55, 113], [96, 85, 74, 93], [90, 90, 90, 90],
];

const SNIP_BEATS = [
  1, 3, 6, 8, 12, 15, 18, 20, 23, 26, 29, 31, 33, 34,
  36, 37, 39, 40, 43, 46, 48, 51, 54, 55, 58, 60, 63,
];
const GRIPPER: JointConfig = {
  id: 'gripper',
  name: 'Gripper',
  axis: 'y',
  minAngleDeg: 71,
  maxAngleDeg: 90,
  initialAngleDeg: 90,
  speedDegPerSec: 95,
  servo: { axis: 'E', centerDeg: 90, direction: 1, offsetDeg: 0 },
};

const danceAxes = ['X', 'Y', 'Z', 'B'] as const;
const robotConfig = {
  ...defaultChallengeDefinition.robotConfig,
  joints: [
    ...defaultChallengeDefinition.robotConfig.joints.map((joint) => ({
      ...joint,
      // Leave room for opening and closing in the same sequential beat.
      speedDegPerSec: joint.servo ? joint.speedDegPerSec * 2 : joint.speedDegPerSec,
    })),
    GRIPPER,
  ],
};
const danceJoints = danceAxes.map((axis) =>
  robotConfig.joints.find((joint) => joint.servo?.axis === axis)!,
);
const untouchedHair = { id: 'mwc-dance-hair', name: 'Offstage', voxels: [{ x: 0, y: 0, z: 0 }] };

export const mwcDanceDefinition: ChallengeDefinition = {
  ...defaultChallengeDefinition,
  id: 'mwc-cut-to-the-beat',
  name: '剪影律動 · Cut to the Beat',
  description: 'Run the editable 64-beat Servo dance with all 27 gripper closures on E.',
  robotConfig,
  // Keep the workbench's required haircut target and its collider offstage.
  voxelConfig: {
    ...defaultChallengeDefinition.voxelConfig,
    origin: [12, 1.5, 0],
    headCenter: [12, 1.42, 0],
  },
  initialHair: untouchedHair,
  targetHair: untouchedHair,
  starterWorkspace: danceWorkspace(),
};

function danceWorkspace(): Record<string, unknown> {
  const blocks: SerializedBlock[] = [];
  const beatMs = 500 * SIMULATION_PLAYBACK_RATE;
  const open = GRIPPER.minAngleDeg;
  const closed = GRIPPER.maxAngleDeg;
  const gripperTravelMs = (closed - open) * 1_000 / GRIPPER.speedDegPerSec;
  const lastSnip = SNIP_BEATS[SNIP_BEATS.length - 1];
  let elapsedMs = 0;

  function move(id: string, joint: JointConfig, from: number, to: number): void {
    if (from === to) return;
    blocks.push({
      type: BLOCK_TYPES.setJointAngle,
      id,
      fields: { [BLOCK_FIELDS.jointId]: joint.id, [BLOCK_FIELDS.angle]: to },
    });
    elapsedMs += Math.abs(to - from) * 1_000 / joint.speedDegPerSec;
  }

  function wait(id: string, durationMs: number): void {
    blocks.push({
      type: BLOCK_TYPES.wait,
      id,
      fields: { [BLOCK_FIELDS.duration]: durationMs },
    });
    elapsedMs += durationMs;
  }

  for (let beat = 1; beat < POSES.length; beat += 1) {
    const id = `dance-${beat}`;
    if (beat <= lastSnip && (beat === 1 || SNIP_BEATS.includes(beat - 1))) {
      // Hold the contact briefly so it reads clearly at preview speed.
      wait(`${id}-hold`, 100);
      move(`${id}-open`, GRIPPER, closed, open);
    }

    danceJoints.forEach((joint, index) => {
      move(`${id}-${danceAxes[index]}`, joint, POSES[beat - 1][index], POSES[beat][index]);
    });

    // Round against the elapsed timeline so Wait-field quantization cannot accumulate.
    const contact = SNIP_BEATS.includes(beat);
    const availableMs = beat * beatMs - elapsedMs - (contact ? gripperTravelMs : 0);
    const waitMs = Math.round(availableMs / WAIT_STEP_MS) * WAIT_STEP_MS;
    wait(`${id}-${contact ? 'before-close' : 'end'}`, waitMs);
    if (contact) move(`${id}-end`, GRIPPER, open, closed);
  }

  for (let index = 0; index < blocks.length - 1; index += 1) {
    blocks[index].next = { block: blocks[index + 1] };
  }
  return { blocks: { languageVersion: 0, blocks: [{ ...blocks[0], x: 40, y: 40 }] } };
}
