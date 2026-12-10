// How brightly the Mother Tree glows right now, shared by the tree, its
// roots, the motes and the light beams. One object, mutated every frame:
// nothing here goes through React state.

const BREATH = 6.5;

export const treeGlow = {
  /** Shared by every shader that moves or pulses with the tree. */
  uniforms: {
    uTime: { value: 0 },
    /** 0..1: breath plus boost, for shaders. */
    uGlow: { value: 0 },
  },
  /** 0..1, eased: how much brighter agents praying at the tree make it. */
  boost: 0,
  /** How many agents are kneeling right now (set by the pilgrims). */
  praying: 0,
  /** Breath (0..1) mixed with the boost, clamped to 0..1. */
  level() {
    const t = this.uniforms.uTime.value;
    const breath = 0.5 - 0.5 * Math.cos((t * Math.PI * 2) / BREATH);
    return Math.min(1, breath * 0.6 + this.boost);
  },
  /** Called once a frame by the tree: eases the boost towards whether anyone is praying. */
  step(dt: number) {
    const target = this.praying > 0 ? 1 : 0;
    this.boost += (target - this.boost) * Math.min(1, dt * 1.5);
  },
};
