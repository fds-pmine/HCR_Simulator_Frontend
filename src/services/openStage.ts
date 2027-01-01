import { defaultChallengeDefinition as base } from '../data/challenges/defaultChallenge';
import { servoJoints } from '../features/robot/servoMapping';
import type { Challenge } from '../types/domain';
import { normalizeChallenge } from './normalizeChallenge';
import { validateChallengeDefinition } from './validation';

const empty = { id: 'empty', name: 'Empty', voxels: [] };
const bundledArm: Challenge['robotConfig'] = {
  ...base.robotConfig,
  joints: base.robotConfig.joints.map(joint => joint.servo
    ? { ...joint, speedDegPerSec: joint.speedDegPerSec * 2 }
    : joint),
  gripper: { ...base.robotConfig.gripper!, speedDegPerSec: 95 },
};

export function openStage(profile = { version: 1, robotConfig: bundledArm }): Challenge {
  const { robotConfig } = profile;
  if (profile.version !== 1 || !robotConfig?.gripper) throw new Error('Unsupported Open Stage profile.');
  validateChallengeDefinition({ ...base, robotConfig });
  const axes = servoJoints(robotConfig);
  if (servoJoints(bundledArm).some((joint, i) => axes[i]?.id !== joint.id)) {
    throw new Error('Open Stage requires X/Y/Z/B/E.');
  }
  return normalizeChallenge({
    ...base,
    id: 'open-stage',
    name: 'Open Stage',
    description: 'Five-axis simulation',
    robotConfig,
    initialHair: empty,
    targetHair: empty,
    starterWorkspace: {},
  });
}
