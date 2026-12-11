/**
 * GLTF loading with explicit progress/error state outside Suspense.
 *
 * drei's `useLoader` gives no byte-level progress, and the panel needs one for
 * the loading state. This module loads the model once, caches the promise and
 * republishes progress to subscribers.
 */

import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import type { Group } from 'three'

export const MODEL_URL = '/models/brain.glb'
/** Byte size of the pinned asset (verified by `npm run verify:model`). */
export const MODEL_BYTES = 5_865_004

export type ModelStatus =
  | { phase: 'loading'; progress: number }
  | { phase: 'ready' }
  | { phase: 'error'; message: string }

type Listener = (status: ModelStatus) => void

let status: ModelStatus = { phase: 'loading', progress: 0 }
let promise: Promise<Group> | null = null
let scene: Group | null = null
const listeners = new Set<Listener>()

function publish(next: ModelStatus): void {
  status = next
  for (const listener of listeners) listener(next)
}

export function getModelStatus(): ModelStatus {
  return status
}

export function subscribeModelStatus(listener: Listener): () => void {
  listeners.add(listener)
  listener(status)
  return () => listeners.delete(listener)
}

/**
 * Load (once) and return the brain scene graph.
 * The returned object is shared; callers must clone before mutating.
 */
export function loadBrainModel(): Promise<Group> {
  if (scene) return Promise.resolve(scene)
  if (promise) return promise

  promise = new Promise<Group>((resolve, reject) => {
    const loader = new GLTFLoader()
    loader.load(
      MODEL_URL,
      (gltf: GLTF) => {
        scene = gltf.scene
        publish({ phase: 'ready' })
        resolve(gltf.scene)
      },
      (event) => {
        const total = event.total || MODEL_BYTES
        const progress = total > 0 ? Math.min(1, event.loaded / total) : 0
        publish({ phase: 'loading', progress })
      },
      (error) => {
        const message = error instanceof Error ? error.message : 'Unknown load error'
        publish({ phase: 'error', message })
        promise = null
        reject(error instanceof Error ? error : new Error(message))
      },
    )
  })
  return promise
}

/** Drop the cached scene (used by the retry action). */
export function resetBrainModel(): void {
  scene = null
  promise = null
  publish({ phase: 'loading', progress: 0 })
}
