import { Bloom, EffectComposer, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';

/**
 * The glow around everything bright (the tree, its roots, the motes): a
 * mipmap bloom at reduced resolution, only on Mother Tree floors. Only
 * colors brighter than the threshold bloom, so the office itself stays crisp.
 * The composer takes over tone mapping from the renderer, so it's re-applied
 * here as the last effect.
 */
export function TreeBloom({ firstPerson }: { firstPerson: boolean }) {
  return (
    <EffectComposer multisampling={4} resolutionScale={0.75}>
      <Bloom mipmapBlur intensity={firstPerson ? 0.9 : 1.15} luminanceThreshold={0.85} luminanceSmoothing={0.2} radius={0.72} resolutionScale={0.5} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
  );
}
