import type { Challenge, JointId, Vec3Tuple } from '../../types/domain';
import { servoJoints } from './servoMapping';
import {
  computeRobotPose,
  createInitialJointAngles,
  type RobotPose,
} from './kinematics';
import type {
  BlockedHeadCollision,
  HeadCollision,
} from './headCollision';

const MAX_ANGULAR_STEP_DEG = 0.5;
const COLLISION_BISECTION_STEPS = 12;

export type PoseConstraint = (
  pose: RobotPose,
) => HeadCollision | undefined;

interface ActiveMove {
  jointId: JointId;
  startAngleDeg: number;
  targetAngleDeg: number;
  durationMs: number;
  elapsedMs: number;
}

export interface MoveAdvanceResult {
  consumedMs: number;
  completed: boolean;
  moved: boolean;
  previousEndEffector: Vec3Tuple;
  currentEndEffector: Vec3Tuple;
  blockedCollision?: BlockedHeadCollision;
}

export class RobotController {
  private readonly configById: Map<
    JointId,
    Challenge['robotConfig']['joints'][number]
  >;
  private jointAngles: Record<JointId, number> = {};
  private activeMove: ActiveMove | undefined;

  constructor(
    private readonly robotConfig: Challenge['robotConfig'],
    private readonly poseConstraint?: PoseConstraint,
  ) {
    this.configById = new Map(
      servoJoints(robotConfig).map((joint) => [joint.id, joint]),
    );
    this.reset();
  }

  reset(): void {
    this.jointAngles = createInitialJointAngles(this.robotConfig);
    const { gripper } = this.robotConfig;
    if (gripper) this.jointAngles[gripper.id] = gripper.initialAngleDeg;
    this.activeMove = undefined;
  }

  beginMove(jointId: JointId, targetAngleDeg: number): void {
    const config = this.configById.get(jointId);
    if (!config) {
      throw new Error(`Unknown joint "${jointId}".`);
    }
    if (
      !Number.isFinite(targetAngleDeg) ||
      targetAngleDeg < config.minAngleDeg ||
      targetAngleDeg > config.maxAngleDeg
    ) {
      throw new Error(
        `Angle ${targetAngleDeg} is outside the range for "${jointId}".`,
      );
    }

    const startAngleDeg = this.jointAngles[jointId];
    this.activeMove = {
      jointId,
      startAngleDeg,
      targetAngleDeg,
      durationMs:
        (Math.abs(targetAngleDeg - startAngleDeg) /
          config.speedDegPerSec) *
        1000,
      elapsedMs: 0,
    };
  }

  advanceMove(deltaMs: number): MoveAdvanceResult {
    if (!this.activeMove) {
      throw new Error('No active robot move.');
    }
    if (!Number.isFinite(deltaMs) || deltaMs < 0) {
      throw new Error('Delta must be a finite non-negative number.');
    }

    const move = this.activeMove;
    const previousPose = this.getPose();
    const previousEndEffector = previousPose.endEffector;
    const remainingMs = Math.max(0, move.durationMs - move.elapsedMs);
    const consumedMs = Math.min(deltaMs, remainingMs);
    const targetElapsedMs = move.elapsedMs + consumedMs;
    const targetProgress =
      move.durationMs === 0 ? 1 : targetElapsedMs / move.durationMs;
    const targetAngle =
      move.startAngleDeg +
      (move.targetAngleDeg - move.startAngleDeg) * targetProgress;
    const blockedCollision = this.advanceAngleWithConstraint(
      move.jointId,
      this.jointAngles[move.jointId],
      targetAngle,
    );

    if (blockedCollision) {
      const safeProgress =
        move.durationMs === 0
          ? 1
          : (blockedCollision.safeAngleDeg - move.startAngleDeg) /
            (move.targetAngleDeg - move.startAngleDeg);
      const safeElapsedMs =
        move.durationMs *
        Math.min(1, Math.max(0, safeProgress));
      const safeConsumedMs = Math.max(
        0,
        safeElapsedMs - move.elapsedMs,
      );
      move.elapsedMs = safeElapsedMs;
      const currentEndEffector = this.getPose().endEffector;

      return {
        consumedMs: safeConsumedMs,
        completed: false,
        moved: !pointsEqual(
          previousEndEffector,
          currentEndEffector,
        ),
        previousEndEffector,
        currentEndEffector,
        blockedCollision,
      };
    }

    move.elapsedMs = targetElapsedMs;
    const currentEndEffector = this.getPose().endEffector;
    const completed = targetProgress >= 1;
    if (completed) {
      this.jointAngles[move.jointId] = move.targetAngleDeg;
      this.activeMove = undefined;
    }

    return {
      consumedMs,
      completed,
      moved: !pointsEqual(previousEndEffector, currentEndEffector),
      previousEndEffector,
      currentEndEffector,
    };
  }

  getAngles(): Readonly<Record<JointId, number>> {
    return { ...this.jointAngles };
  }

  getPose(): RobotPose {
    return computeRobotPose(this.robotConfig, this.jointAngles);
  }

  hasActiveMove(): boolean {
    return this.activeMove !== undefined;
  }

  /** Apply one pre-certified synchronous trajectory sample. */
  setTrajectoryAngles(
    angles: Readonly<Record<JointId, number>>,
  ): MoveAdvanceResult {
    if (this.activeMove) {
      throw new Error('Cannot replay a trajectory while a Servo move is active.');
    }
    const previousEndEffector = this.getPose().endEffector;
    const candidateAngles: Record<JointId, number> = {};
    for (const config of this.robotConfig.joints) {
      const jointId = config.id;
      const angle = angles[jointId];
      if (
        !Number.isFinite(angle) ||
        angle < config.minAngleDeg ||
        angle > config.maxAngleDeg
      ) {
        throw new Error(
          `Trajectory angle ${angle} is outside the range for "${jointId}".`,
        );
      }
      candidateAngles[jointId] = angle;
    }
    const currentPose = computeRobotPose(this.robotConfig, candidateAngles);
    const collision = this.poseConstraint?.(currentPose);
    if (collision) {
      throw new Error(
        `${collision.partLabel} collides with the head in a certified trajectory.`,
      );
    }
    this.jointAngles = candidateAngles;
    return {
      consumedMs: 0,
      completed: true,
      moved: !pointsEqual(previousEndEffector, currentPose.endEffector),
      previousEndEffector,
      currentEndEffector: currentPose.endEffector,
    };
  }

  private advanceAngleWithConstraint(
    jointId: JointId,
    startAngleDeg: number,
    targetAngleDeg: number,
  ): BlockedHeadCollision | undefined {
    if (!this.poseConstraint) {
      this.jointAngles[jointId] = targetAngleDeg;
      return undefined;
    }

    const deltaAngle = targetAngleDeg - startAngleDeg;
    const stepCount = Math.max(
      1,
      Math.ceil(Math.abs(deltaAngle) / MAX_ANGULAR_STEP_DEG),
    );
    let lastSafeAngle = startAngleDeg;

    for (let index = 1; index <= stepCount; index += 1) {
      const candidateAngle =
        startAngleDeg + deltaAngle * (index / stepCount);
      this.jointAngles[jointId] = candidateAngle;
      const collision = this.poseConstraint(this.getPose());

      if (!collision) {
        lastSafeAngle = candidateAngle;
        continue;
      }

      let safeAngle = lastSafeAngle;
      let collidingAngle = candidateAngle;
      let boundaryCollision = collision;
      for (
        let iteration = 0;
        iteration < COLLISION_BISECTION_STEPS;
        iteration += 1
      ) {
        const midpoint = (safeAngle + collidingAngle) / 2;
        this.jointAngles[jointId] = midpoint;
        const midpointCollision = this.poseConstraint(this.getPose());
        if (midpointCollision) {
          collidingAngle = midpoint;
          boundaryCollision = midpointCollision;
        } else {
          safeAngle = midpoint;
        }
      }

      this.jointAngles[jointId] = safeAngle;
      return {
        ...boundaryCollision,
        jointId,
        safeAngleDeg: safeAngle,
      };
    }

    return undefined;
  }
}

function pointsEqual(a: Vec3Tuple, b: Vec3Tuple): boolean {
  return (
    Math.abs(a[0] - b[0]) < Number.EPSILON &&
    Math.abs(a[1] - b[1]) < Number.EPSILON &&
    Math.abs(a[2] - b[2]) < Number.EPSILON
  );
}
