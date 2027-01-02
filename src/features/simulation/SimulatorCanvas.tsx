import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { applyProps, Canvas, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { AlertTriangle, LoaderCircle, RotateCcw } from 'lucide-react';
import type { WebGLRenderer } from 'three';
import type { SimulationEngine } from './SimulationEngine';
import { useSimulationSnapshot } from './useSimulationSnapshot';
import { readSceneTokens } from '../../theme/sceneTokens';
import { useSceneTokens } from '../../theme/useSceneTokens';
import { resolveTheme } from '../../theme/theme';
import { SimulationTicker } from './SimulationTicker';
import { RobotModel } from '../robot/RobotModel';
import { VoxelHair } from '../voxel/VoxelHair';
import { supportsWebGL } from './webglSupport';
import type {
  CutterGridProfileV1,
  CutterGridProfileV2,
  CutterGridProfileV3,
  CutterGridProfileV4,
  CutterTrajectoryPlanV1,
  CutterTrajectoryPlanV2,
  CutterTrajectoryPlanV3,
  CutterTrajectoryPlanV4,
} from '../cutter-grid/types';
import { CutterGridOverlay } from '../cutter-grid/CutterGridOverlay';
import { useLocalization } from '../preferences/localization';

interface SimulatorCanvasProps {
  engine: SimulationEngine;
  showTarget: boolean;
  cutterGrid?: {
    profile: CutterGridProfileV1 | CutterGridProfileV2 | CutterGridProfileV3 | CutterGridProfileV4;
    plan?: CutterTrajectoryPlanV1 | CutterTrajectoryPlanV2 | CutterTrajectoryPlanV3 | CutterTrajectoryPlanV4;
    visible: boolean;
  };
}

export type SceneRenderState =
  | 'ready'
  | 'context-lost'
  | 'recovering';

export function SimulatorCanvas({
  engine,
  showTarget,
  cutterGrid,
}: SimulatorCanvasProps) {
  const { t } = useLocalization();
  const [webglSupported] = useState(supportsWebGL);
  const [renderState, setRenderState] =
    useState<SceneRenderState>('recovering');
  const [canvasGeneration, setCanvasGeneration] = useState(0);
  const resumeAfterRecoveryRef = useRef(false);

  const reinitializeCanvas = useCallback(() => {
    setRenderState('recovering');
    setCanvasGeneration((generation) => generation + 1);
  }, []);

  const handleContextLost = useCallback(() => {
    if (engine.getSnapshot().status === 'running') {
      resumeAfterRecoveryRef.current = true;
      engine.pause();
    } else {
      resumeAfterRecoveryRef.current = false;
    }
    setRenderState('context-lost');
  }, [engine]);

  const handleCanvasCreated = useCallback(
    (gl: WebGLRenderer) => {
      // The scene's own floor colour, so frame zero is already in the right
      // theme. Later flips are handled inside the scene, where a re-render can
      // reach the renderer without remounting the canvas.
      gl.setClearColor(readSceneTokens(resolveTheme()).stage, 1);
      setRenderState('ready');

      if (resumeAfterRecoveryRef.current) {
        resumeAfterRecoveryRef.current = false;
        engine.resume();
      }
    },
    [engine],
  );

  if (!webglSupported) {
    return (
      <div className="webgl-fallback" role="alert">
        <strong>{t('programError')}</strong>
        <span>{t('webglUnsupported')}</span>
      </div>
    );
  }

  return (
    <div
      className="simulator-canvas"
      data-testid="simulator-canvas"
      data-render-state={renderState}
      aria-label={t('simulationStatus')}
    >
      <Canvas
        key={canvasGeneration}
        shadows="basic"
        dpr={[1, 1.25]}
        camera={{
          position: engine.isOpenStage ? [0.5, 3.1, 5.6] : [3.8, 3.1, 4.8],
          fov: 42,
          near: 0.1,
          far: 50,
        }}
        gl={{
          antialias: true,
          alpha: false,
        }}
        onCreated={({ gl }) => handleCanvasCreated(gl)}
      >
        <WebGLContextGuard
          onContextLost={handleContextLost}
          onContextRestored={reinitializeCanvas}
        />
        <SimulatorScene
          engine={engine}
          showTarget={showTarget}
          {...(cutterGrid ? { cutterGrid } : {})}
        />
      </Canvas>
      {renderState !== 'ready' ? (
        <div
          className="scene-status-overlay"
          role={renderState === 'context-lost' ? 'alert' : 'status'}
        >
          {renderState === 'context-lost' ? (
            <>
              <AlertTriangle size={24} />
              <strong>{t('paused')}</strong>
              <span>{t('programError')}</span>
              <button type="button" onClick={reinitializeCanvas}>
                <RotateCcw size={15} />
                {t('reset')}
              </button>
            </>
          ) : (
            <>
              <LoaderCircle className="spin" size={22} />
              <strong>{t('loading')}…</strong>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

function SimulatorScene({
  engine,
  showTarget,
  cutterGrid,
}: SimulatorCanvasProps) {
  const snapshot = useSimulationSnapshot(engine);
  const challenge = engine.getChallenge();
  const tokens = useSceneTokens();
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  useEffect(() => {
    if (!engine.isOpenStage) return;
    applyProps(camera, { zoom: Math.min(1, 1.1 * size.width / size.height) });
    camera.updateProjectionMatrix();
  }, [camera, engine, size.width, size.height]);

  // The clear colour is set once when the canvas is created, so a theme change
  // after that has to reach the renderer directly. Nothing here remounts the
  // canvas: dropping the WebGL context would lose the camera the student has
  // orbited to, and would collide with the context-loss recovery path.
  useEffect(() => {
    gl.setClearColor(tokens.stage, 1);
  }, [gl, tokens.stage]);

  return (
    <>
      <SimulationTicker engine={engine} />
      <color attach="background" args={[tokens.stage]} />
      <fog attach="fog" args={[tokens.stage, tokens.fogNear, tokens.fogFar]} />
      <ambientLight intensity={tokens.ambientIntensity} />
      <hemisphereLight
        intensity={tokens.hemiIntensity}
        color={tokens.stageSky}
        groundColor={tokens.stageBounce}
      />
      <directionalLight
        castShadow
        position={[3.5, 6, 3.5]}
        intensity={tokens.keyIntensity}
        color={tokens.stageKey}
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
      />

      <RobotModel
        engine={engine}
        activeJointId={snapshot.activeJointId}
      />
      {!engine.isOpenStage && (
        <>
          <Head center={challenge.voxelConfig.headCenter} scale={challenge.voxelConfig.headScale} />
          <VoxelHair voxels={snapshot.hairVoxels} voxelConfig={challenge.voxelConfig} />
          {showTarget && (
            <VoxelHair
              voxels={challenge.targetHair.voxels}
              voxelConfig={challenge.voxelConfig}
              variant="target"
            />
          )}
        </>
      )}
      {cutterGrid?.visible ? (
        <CutterGridOverlay
          profile={cutterGrid.profile}
          executedStepCount={snapshot.cutterGrid?.stepIndex ?? 0}
          challenge={challenge}
          {...(cutterGrid.plan ? { plan: cutterGrid.plan } : {})}
        />
      ) : null}

      <gridHelper
        args={[12, 48, tokens.gridMajor, tokens.gridMinor]}
        position={[0, 0.002, 0]}
      />
      {/*
        A shadow-only floor, not a lit plane painted the background colour.
        A lit plane is tone-mapped and the background clear is not, so the two
        can only coincide by accident — invisible when both are near-black, a
        visible horizon seam as soon as the stage is bright. This way the floor
        is exactly the background in both themes, and the shadow's weight
        becomes a value we choose.
      */}
      <mesh
        receiveShadow
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.012, 0]}
      >
        <planeGeometry args={[12, 12]} />
        <shadowMaterial
          transparent
          color={tokens.shadowColor}
          opacity={tokens.shadowOpacity}
        />
      </mesh>
      <OrbitControls
        makeDefault
        target={engine.isOpenStage ? [0.5, 1.3, 0.1] : [1.15, 1.25, 0]}
        minDistance={2.4}
        maxDistance={8}
        minPolarAngle={0.25}
        maxPolarAngle={Math.PI / 2.04}
        enableDamping
      />
    </>
  );
}

function WebGLContextGuard({
  onContextLost,
  onContextRestored,
}: {
  onContextLost: () => void;
  onContextRestored: () => void;
}) {
  const gl = useThree((state) => state.gl) as WebGLRenderer;

  useEffect(() => {
    const canvas = gl.domElement;
    const handleLost = (event: Event) => {
      event.preventDefault();
      onContextLost();
    };
    const handleRestored = () => onContextRestored();

    canvas.addEventListener('webglcontextlost', handleLost);
    canvas.addEventListener('webglcontextrestored', handleRestored);

    return () => {
      canvas.removeEventListener('webglcontextlost', handleLost);
      canvas.removeEventListener(
        'webglcontextrestored',
        handleRestored,
      );
    };
  }, [gl, onContextLost, onContextRestored]);

  return null;
}

function Head({
  center,
  scale,
}: {
  center: readonly [number, number, number];
  scale: readonly [number, number, number];
}) {
  const tokens = useSceneTokens();

  return (
    <group position={center}>
      <mesh castShadow receiveShadow scale={scale}>
        <sphereGeometry args={[1, 24, 18]} />
        <meshStandardMaterial color={tokens.skin} roughness={0.82} />
      </mesh>
      <mesh position={[scale[0] * 0.94, 0.02, -0.2]}>
        <sphereGeometry args={[0.045, 12, 8]} />
        <meshStandardMaterial color={tokens.eye} />
      </mesh>
      <mesh position={[scale[0] * 0.94, 0.02, 0.2]}>
        <sphereGeometry args={[0.045, 12, 8]} />
        <meshStandardMaterial color={tokens.eye} />
      </mesh>
    </group>
  );
}
