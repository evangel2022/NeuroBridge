/**
 * Studio lighting for the anatomy stage.
 *
 * A cool key from the upper front-left, a warm cyan/violet fill from the right
 * and a soft ambient base — the look of an editorial anatomical render rather
 * than a game scene. No post-processing pass is used, so the effect must come
 * from the lights and the surface shader.
 */

import { Environment, Lightformer } from '@react-three/drei'

export function StudioLights({ quality }: { quality: 'high' | 'balanced' | 'performance' }) {
  return (
    <>
      <ambientLight intensity={0.3} color="#9fb2cc" />
      <hemisphereLight intensity={0.38} color="#8fb4e8" groundColor="#2a1f2c" />
      <directionalLight position={[-5, 7, 6]} intensity={2.9} color="#f2f7ff" />
      <directionalLight position={[6, 2.5, -4]} intensity={1.15} color="#6fd0e4" />
      <directionalLight position={[0, -4, 3]} intensity={0.45} color="#9a7fd0" />
      <pointLight position={[0, 1.5, 8]} intensity={22} distance={30} decay={2} color="#d3e2ff" />

      {quality !== 'performance' ? (
        <Environment resolution={quality === 'high' ? 128 : 64} frames={1}>
          <Lightformer intensity={2.4} position={[0, 5, -6]} scale={[12, 6, 1]} color="#cfe0ff" />
          <Lightformer intensity={1.1} position={[-6, 1, 3]} scale={[8, 4, 1]} color="#8be3f0" />
          <Lightformer intensity={0.9} position={[6, -2, 2]} scale={[8, 4, 1]} color="#b79bf0" />
        </Environment>
      ) : null}
    </>
  )
}
