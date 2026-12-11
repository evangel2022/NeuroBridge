import { useEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import { MODEL_URL } from './modelLoader'

/**
 * Loads the anatomy GLB through drei's suspense cache, which first checks our
 * progress-reporting loader, and keeps at least one render scheduled while it
 * resolves. Without this a `frameloop="always"` canvas is the only guarantee
 * that Suspense can resolve on a fresh mount during a React transition.
 */
export function Primer() {
  useGLTF(MODEL_URL, true)
  const invalidate = useThree((s) => s.invalidate)
  const first = useRef(true)
  useEffect(() => {
    if (!first.current) return
    first.current = false
    invalidate()
  }, [invalidate])
  return null
}
