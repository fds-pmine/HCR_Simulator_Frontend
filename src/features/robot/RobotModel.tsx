import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Billboard } from '@react-three/drei';
import { useSceneTokens } from '../../theme/useSceneTokens';
import type { Group } from 'three';
import { MathUtils } from 'three';
import type { SimulationEngine } from '../simulation/SimulationEngine';
import type { JointId } from '../../types/domain';
import { toGeometricAngles } from './servoMapping';

interface RobotModelProps {
  engine: SimulationEngine;
  activeJointId?: JointId;
}

/**
 * The arm's colours, from the active theme.
 *
 * Emissive intensity is a dark-mode device and drops close to zero in light:
 * on a bright stage, self-illumination does not glow, it flattens the form and
 * reads as a printing error. The "this joint is active" signal is carried by
 * the teal-to-amber hue jump, which is unambiguous on either ground.
 */
function useRobotColours() {
  const tokens = useSceneTokens();
  return {
    base: tokens.robotBase,
    link: tokens.robotLink,
    joint: tokens.robotJoint,
    activeJoint: tokens.robotJointActive,
    tool: tokens.robotTool,
    blade: tokens.robotBlade,
    jointActiveEmissive: tokens.jointActiveEmissive,
    toolEmissive: tokens.toolEmissive,
  };
}

export function RobotModel({
  engine,
  activeJointId,
}: RobotModelProps) {
  const COLORS = useRobotColours();
  const baseYawRef = useRef<Group>(null);
  const shoulderRollRef = useRef<Group>(null);
  const shoulderRef = useRef<Group>(null);
  const elbowRef = useRef<Group>(null);
  const wristRef = useRef<Group>(null);
  const leftJaw = useRef<Group>(null);
  const rightJaw = useRef<Group>(null);
  const challenge = engine.getChallenge();
  const { geometry, gripper } = challenge.robotConfig;

  useFrame(() => {
    // Servo degrees in, geometric rotations out — the same conversion
    // `computeRobotPose` does, because this is the one consumer that builds its
    // transform from the angles directly rather than from a pose. Skipping it
    // here would draw an arm that disagreed with the arm being scored.
    const state = engine.robotController.getAngles();
    const angles = toGeometricAngles(challenge.robotConfig, state);

    if (baseYawRef.current) {
      baseYawRef.current.rotation.y = MathUtils.degToRad(angles.baseYaw);
    }
    if (shoulderRollRef.current) {
      shoulderRollRef.current.rotation.x = MathUtils.degToRad(
        angles.shoulderRoll,
      );
    }
    if (shoulderRef.current) {
      shoulderRef.current.rotation.z = MathUtils.degToRad(
        angles.shoulder,
      );
    }
    if (elbowRef.current) {
      elbowRef.current.rotation.z = MathUtils.degToRad(angles.elbow);
    }
    if (wristRef.current) {
      wristRef.current.rotation.z = MathUtils.degToRad(angles.wrist);
    }
    if (gripper && leftJaw.current && rightJaw.current) {
      // Visual travel only: keep the fingertips inside the existing contact sphere.
      const angle = state[gripper.id] ?? gripper.initialAngleDeg;
      const turn = MathUtils.mapLinear(angle, gripper.minAngleDeg, gripper.maxAngleDeg, -0.05, 0.45);
      leftJaw.current.rotation.y = -turn;
      rightJaw.current.rotation.y = turn;
    }
  });

  return (
    <group position={geometry.basePosition}>
      <mesh
        castShadow
        receiveShadow
        position={[0, geometry.shoulderHeight / 2, 0]}
      >
        <cylinderGeometry
          args={[0.28, 0.34, geometry.shoulderHeight, 24]}
        />
        <meshStandardMaterial color={COLORS.base} roughness={0.58} />
      </mesh>

      <group
        ref={baseYawRef}
        position={[0, geometry.shoulderHeight, 0]}
      >
        <Joint
          active={activeJointId === 'baseYaw'}
          scale={0.18}
        />
        <group ref={shoulderRollRef}>
          <ShoulderRollJoint
            active={activeJointId === 'shoulderRoll'}
          />
          <group ref={shoulderRef}>
            <Joint
              active={activeJointId === 'shoulder'}
              scale={0.13}
            />
            <Link length={geometry.upperArmLength} />
            <group
              ref={elbowRef}
              position={[geometry.upperArmLength, 0, 0]}
            >
              <Joint
                active={activeJointId === 'elbow'}
                scale={0.15}
              />
              <Link length={geometry.forearmLength} />
              <group
                ref={wristRef}
                position={[geometry.forearmLength, 0, 0]}
              >
                <Joint
                  active={activeJointId === 'wrist'}
                  scale={0.13}
                />
                <Tool
                  showContact={!engine.isOpenStage}
                  leftJaw={leftJaw}
                  rightJaw={rightJaw}
                  active={activeJointId === gripper?.id && !!gripper}
                  length={geometry.toolLength}
                  radius={geometry.toolRadius}
                />
              </group>
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}

function ShoulderRollJoint({ active }: { active: boolean }) {
  const COLORS = useRobotColours();
  return (
    <mesh castShadow rotation={[0, Math.PI / 2, 0]}>
      <torusGeometry args={[0.2, 0.045, 12, 28]} />
      <meshStandardMaterial
        color={active ? COLORS.activeJoint : COLORS.joint}
        emissive={active ? COLORS.activeJoint : '#000000'}
        emissiveIntensity={active ? COLORS.jointActiveEmissive : 0}
        metalness={0.36}
        roughness={0.3}
      />
    </mesh>
  );
}

function Link({ length }: { length: number }) {
  const COLORS = useRobotColours();
  return (
    <mesh castShadow receiveShadow position={[length / 2, 0, 0]}>
      <boxGeometry args={[length, 0.13, 0.13]} />
      <meshStandardMaterial
        color={COLORS.link}
        metalness={0.35}
        roughness={0.36}
      />
    </mesh>
  );
}

function Joint({
  active,
  scale,
}: {
  active: boolean;
  scale: number;
}) {
  const COLORS = useRobotColours();
  return (
    <mesh castShadow>
      <sphereGeometry args={[scale, 24, 18]} />
      <meshStandardMaterial
        color={active ? COLORS.activeJoint : COLORS.joint}
        emissive={active ? COLORS.activeJoint : '#000000'}
        emissiveIntensity={active ? COLORS.jointActiveEmissive : 0}
        metalness={0.28}
        roughness={0.32}
      />
    </mesh>
  );
}

function Tool({ length, radius, leftJaw, rightJaw, active, showContact }: {
  showContact: boolean;
  length: number;
  radius: number;
  leftJaw: React.RefObject<Group | null>;
  rightJaw: React.RefObject<Group | null>;
  active: boolean;
}) {
  const COLORS = useRobotColours();
  const shaftLength = length - Math.min(radius * 0.3, length / 2);
  return (
    <group>
      <mesh
        castShadow
        position={[shaftLength / 2, 0, 0]}
        rotation={[0, 0, Math.PI / 2]}
      >
        <cylinderGeometry args={[0.055, 0.075, shaftLength, 16]} />
        <meshStandardMaterial
          color={COLORS.blade}
          metalness={0.7}
          roughness={0.25}
        />
      </mesh>
      {[-1, 1].map((side) => (
        <group
          key={side}
          ref={side < 0 ? leftJaw : rightJaw}
          position={[length - radius * 0.4, 0, side * radius * 0.31]}
        >
          <mesh
            castShadow
            position={[radius * 0.1, 0, side * radius * 0.07]}
            rotation={[0, -side * Math.PI / 5, 0]}
          >
            <boxGeometry args={[radius * 0.66, radius * 0.34, radius * 0.26]} />
            <meshStandardMaterial color={COLORS.blade} metalness={0.7} roughness={0.25} />
          </mesh>
          <mesh
            castShadow
            position={[radius * 0.62, 0, side * radius * 0.19]}
            rotation={[0, side * Math.PI / 12, 0]}
          >
            <boxGeometry args={[radius * 0.56, radius * 0.29, radius * 0.23]} />
            <meshStandardMaterial color={active ? COLORS.activeJoint : COLORS.tool} metalness={0.25} roughness={0.35} />
          </mesh>
        </group>
      ))}
      {showContact && (
        <Billboard position={[length, 0, 0]}>
          <mesh>
            <sphereGeometry args={[radius, 24, 18]} />
            <meshStandardMaterial
              color={COLORS.tool}
              emissive={COLORS.tool}
              emissiveIntensity={COLORS.toolEmissive}
              transparent
              depthWrite={false}
              opacity={0.07}
            />
          </mesh>
          <mesh>
            <ringGeometry args={[radius * 0.94, radius, 48]} />
            <meshBasicMaterial color={COLORS.tool} transparent opacity={0.72} depthWrite={false} />
          </mesh>
        </Billboard>
      )}
    </group>
  );
}
