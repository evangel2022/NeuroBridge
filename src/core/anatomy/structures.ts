/**
 * Anatomy metadata for the bundled BodyParts3D-derived model.
 *
 * Structure ids, FMA identifiers and the source-mesh grouping are derived from
 * organui/brain-3d (MIT © OrganUI contributors), which prepared the model from
 * BodyParts3D 4.0 (CC BY 4.0 © DBCLS). Descriptions were rewritten for
 * NeuroBridge Studio, and colours are replaced by the studio's scientific
 * palette. See THIRD_PARTY_NOTICES.md and docs/reuse/ for full provenance.
 */

export type AnatomyGroup =
  | 'Cerebral lobes'
  | 'Deep structures'
  | 'Brainstem & cerebellum'
  | 'Ventricular spaces'

export type Hemisphere = 'Left' | 'Right' | 'Midline'

export interface StructureDef {
  id: string
  fma: string
  name: string
  group: AnatomyGroup
  hemisphere: Hemisphere
  /** Base surface colour for the realistic rendering. */
  color: string
  description: string
  /** True when normally hidden inside / beneath the cerebrum. */
  internal: boolean
  /** Approximate centroid in model space (used for framing and labels). */
  focus?: [number, number, number]
}

export const STRUCTURES: readonly StructureDef[] = [
  {
    id: 'left-frontal',
    fma: 'FMA72970',
    name: 'Left frontal lobe',
    group: 'Cerebral lobes',
    hemisphere: 'Left',
    color: '#c9a89d',
    description:
      'Anterior lobe of the left hemisphere; supports motor output, language production and executive control.',
    internal: false,
  },
  {
    id: 'right-frontal',
    fma: 'FMA72969',
    name: 'Right frontal lobe',
    group: 'Cerebral lobes',
    hemisphere: 'Right',
    color: '#ceada1',
    description:
      'Anterior lobe of the right hemisphere; involved in motor planning, attention and behavioural control.',
    internal: false,
  },
  {
    id: 'left-parietal',
    fma: 'FMA72974',
    name: 'Left parietal lobe',
    group: 'Cerebral lobes',
    hemisphere: 'Left',
    color: '#c2ab8e',
    description:
      'Integrates somatosensory input and supports spatial reasoning in the left hemisphere.',
    internal: false,
  },
  {
    id: 'right-parietal',
    fma: 'FMA72973',
    name: 'Right parietal lobe',
    group: 'Cerebral lobes',
    hemisphere: 'Right',
    color: '#c8b495',
    description:
      'Integrates somatosensory input and maintains body-centred spatial attention.',
    internal: false,
  },
  {
    id: 'left-temporal',
    fma: 'FMA72972',
    name: 'Left temporal lobe',
    group: 'Cerebral lobes',
    hemisphere: 'Left',
    color: '#b08d85',
    description:
      'Lateral lobe beneath the Sylvian fissure; auditory and language processing, memory formation.',
    internal: false,
  },
  {
    id: 'right-temporal',
    fma: 'FMA72971',
    name: 'Right temporal lobe',
    group: 'Cerebral lobes',
    hemisphere: 'Right',
    color: '#b7958d',
    description:
      'Lateral lobe of the right hemisphere; auditory processing, prosody and visual object recognition.',
    internal: false,
  },
  {
    id: 'left-occipital',
    fma: 'FMA72976',
    name: 'Left occipital lobe',
    group: 'Cerebral lobes',
    hemisphere: 'Left',
    color: '#9f9189',
    description: 'Posterior lobe containing primary visual cortex for the right visual field.',
    internal: false,
  },
  {
    id: 'right-occipital',
    fma: 'FMA72975',
    name: 'Right occipital lobe',
    group: 'Cerebral lobes',
    hemisphere: 'Right',
    color: '#a89a91',
    description: 'Posterior lobe containing primary visual cortex for the left visual field.',
    internal: false,
  },
  {
    id: 'left-hippocampus',
    fma: 'FMA72714',
    name: 'Left hippocampus',
    group: 'Deep structures',
    hemisphere: 'Left',
    color: '#c4a163',
    description:
      'Curved medial temporal structure central to consolidating declarative memory. Deep to the cerebral surface.',
    internal: true,
    focus: [0.8, -0.1, -0.2],
  },
  {
    id: 'right-hippocampus',
    fma: 'FMA72713',
    name: 'Right hippocampus',
    group: 'Deep structures',
    hemisphere: 'Right',
    color: '#cda96c',
    description:
      'Medial temporal memory structure; typically hidden beneath the cerebral mantle unless isolated.',
    internal: true,
    focus: [-0.8, -0.1, -0.2],
  },
  {
    id: 'midbrain',
    fma: 'FMA61993',
    name: 'Midbrain',
    group: 'Brainstem & cerebellum',
    hemisphere: 'Midline',
    color: '#9d8378',
    description:
      'Upper brainstem between thalamus and pons; relays visual and auditory signals, regulates arousal.',
    internal: true,
  },
  {
    id: 'pons',
    fma: 'FMA67943',
    name: 'Pons',
    group: 'Brainstem & cerebellum',
    hemisphere: 'Midline',
    color: '#a58a7c',
    description: 'Bulging middle brainstem; bridges the cerebrum and cerebellum.',
    internal: true,
  },
  {
    id: 'medulla',
    fma: 'FMA62004',
    name: 'Medulla oblongata',
    group: 'Brainstem & cerebellum',
    hemisphere: 'Midline',
    color: '#8f766e',
    description:
      'Lowest brainstem segment, continuous with the spinal cord; autonomic control.',
    internal: true,
  },
  {
    id: 'cerebellum',
    fma: 'FMA67944',
    name: 'Cerebellum',
    group: 'Brainstem & cerebellum',
    hemisphere: 'Midline',
    color: '#b0a08c',
    description:
      'Highly folded structure behind the brainstem; coordinates movement timing and balance.',
    internal: false,
    focus: [0, -0.9, -0.75],
  },
  {
    id: 'left-lateral-ventricle',
    fma: 'FMA78450',
    name: 'Left lateral ventricle',
    group: 'Ventricular spaces',
    hemisphere: 'Left',
    color: '#7fa3b5',
    description: 'CSF-filled cavity in the left cerebral hemisphere.',
    internal: true,
    focus: [0.55, 0.15, 0.1],
  },
  {
    id: 'right-lateral-ventricle',
    fma: 'FMA78449',
    name: 'Right lateral ventricle',
    group: 'Ventricular spaces',
    hemisphere: 'Right',
    color: '#87aabd',
    description: 'CSF-filled cavity in the right cerebral hemisphere.',
    internal: true,
    focus: [-0.55, 0.15, 0.1],
  },
  {
    id: 'third-ventricle',
    fma: 'FMA78454',
    name: 'Third ventricle',
    group: 'Ventricular spaces',
    hemisphere: 'Midline',
    color: '#6f96a0',
    description: 'Narrow midline cavity between the thalami, linked to both lateral ventricles.',
    internal: true,
  },
  {
    id: 'cerebral-aqueduct',
    fma: 'FMA78467',
    name: 'Cerebral aqueduct',
    group: 'Ventricular spaces',
    hemisphere: 'Midline',
    color: '#5f868f',
    description: 'Channel through the midbrain connecting the third and fourth ventricles.',
    internal: true,
  },
  {
    id: 'fourth-ventricle',
    fma: 'FMA78469',
    name: 'Fourth ventricle',
    group: 'Ventricular spaces',
    hemisphere: 'Midline',
    color: '#7b9ea5',
    description: 'Cavity between brainstem and cerebellum.',
    internal: true,
  },
] as const

export const STRUCTURE_BY_ID: Record<string, StructureDef> = Object.fromEntries(
  STRUCTURES.map((s) => [s.id, s]),
)

export const ANATOMY_GROUPS: readonly AnatomyGroup[] = [
  'Cerebral lobes',
  'Deep structures',
  'Brainstem & cerebellum',
  'Ventricular spaces',
] as const

export function structuresInGroup(group: AnatomyGroup): StructureDef[] {
  return STRUCTURES.filter((s) => s.group === group)
}

/**
 * Which structures belong to each major anatomical region, expressed as
 * user-facing region cards (L/R pairs collapsed where it helps navigation).
 */
export interface RegionDef {
  id: string
  label: string
  structures: string[]
  /** Named view that best reveals this region. */
  view: ViewId
}

export type ViewId =
  | 'anterior'
  | 'posterior'
  | 'left'
  | 'right'
  | 'superior'
  | 'inferior'

export const REGIONS: readonly RegionDef[] = [
  {
    id: 'frontal',
    label: 'Frontal',
    structures: ['left-frontal', 'right-frontal'],
    view: 'anterior',
  },
  {
    id: 'parietal',
    label: 'Parietal',
    structures: ['left-parietal', 'right-parietal'],
    view: 'superior',
  },
  {
    id: 'temporal',
    label: 'Temporal',
    structures: ['left-temporal', 'right-temporal'],
    view: 'left',
  },
  {
    id: 'occipital',
    label: 'Occipital',
    structures: ['left-occipital', 'right-occipital'],
    view: 'posterior',
  },
  {
    id: 'cerebellum',
    label: 'Cerebellum',
    structures: ['cerebellum'],
    view: 'posterior',
  },
  {
    id: 'brainstem',
    label: 'Brainstem',
    structures: ['midbrain', 'pons', 'medulla'],
    view: 'left',
  },
] as const

/**
 * Camera directions (model space) for each named anatomical view.
 * Model convention: +Z is anterior, +Y is superior.
 */
export const VIEW_DIRECTIONS: Record<ViewId, [number, number, number]> = {
  anterior: [0, 0.1, 1],
  posterior: [0, 0.1, -1],
  left: [1, 0.04, 0],
  right: [-1, 0.04, 0],
  superior: [0, 1, 0.001],
  inferior: [0, -1, 0.001],
}

/** View that best frames each region (used by the region quick-select). */
export const REGION_VIEWS: Record<string, ViewId> = {
  frontal: 'anterior',
  parietal: 'superior',
  temporal: 'left',
  occipital: 'posterior',
  cerebellum: 'posterior',
  brainstem: 'left',
}

export const VIEW_LABELS: Record<ViewId, string> = {
  anterior: 'Anterior',
  posterior: 'Posterior',
  left: 'Left lateral',
  right: 'Right lateral',
  superior: 'Superior',
  inferior: 'Inferior',
}
