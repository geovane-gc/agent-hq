import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

// The window onto a pixel scene (the floor, the balcony, the campus): a scrolling stage the scene is scaled into, framed on the
// part worth looking at, and the button that changes the scale.

/** The views: framed on `box` (the default), the whole scene, or a fixed scale around `box`. */
const ZOOMS = ['focus', 'floor', 1, 1.5, 2] as const;
const ZOOM_LABEL = { focus: 'Focus', floor: 'Whole' } as const;
/** Room the HUD takes around the framed area: the corner buttons above, the voice bar below. */
const HUD = { top: 76, bottom: 76, side: 24 };

export interface Box { x: number; y: number; w: number; h: number }

const quarters = (z: number, min: number, max: number) => Math.max(min, Math.min(max, Math.floor(z * 4) / 4));

export function PixelFrame(props: {
  scene: { w: number; h: number };
  /** The scene pixels to frame by default. */
  box: Box;
  /** Decorating: the drawer takes the bottom of the screen, and the scene keeps the frame it was opened with. */
  decorating?: boolean;
  worldRef?: { current: HTMLDivElement | null };
  worldStyle?: CSSProperties;
  /** The pointer over the scene, in scene pixels. */
  onPointerMove?: (e: PointerEvent, at: { x: number; y: number }) => void;
  onClick?: (e: MouseEvent, at: { x: number; y: number }) => void;
  className?: string;
  children: ReactNode;
}) {
  const { scene, box, decorating } = props;
  const frame = useRef<HTMLDivElement>(null);
  const own = useRef<HTMLDivElement>(null);
  const worldEl = props.worldRef ?? own;
  const [avail, setAvail] = useState({ w: 0, h: 0 });
  const [picked, setPicked] = useState<(typeof ZOOMS)[number]>('focus');
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    // The drawer's padding while decorating is not room for the scene.
    const measure = () => setAvail({ w: el.clientWidth, h: el.clientHeight - parseFloat(getComputedStyle(el).paddingBottom) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [decorating]);
  const usable = { w: avail.w - 2 * HUD.side, h: avail.h - HUD.top - (decorating ? 0 : HUD.bottom) };
  const zoom = typeof picked === 'number' ? picked
    : picked === 'focus' ? quarters(Math.min(usable.w / (box.w + 32), usable.h / (box.h + 32)), 0.5, 3)
    : quarters(Math.min(avail.w / scene.w, avail.h / scene.h), 0.5, 2);
  // Centre the framed area in what the HUD leaves free (the whole scene is centred by the stage itself).
  useEffect(() => {
    const el = frame.current;
    if (!el || !avail.w || picked === 'floor') return;
    el.scrollTo({ left: (box.x + box.w / 2) * zoom - (HUD.side + usable.w / 2), top: (box.y + box.h / 2) * zoom - (HUD.top + usable.h / 2) });
  }, [picked, zoom, box.x, box.y, box.w, box.h, avail.w, avail.h]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (e: MouseEvent | PointerEvent) => {
    const r = worldEl.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  };
  return (
    <div className={`scene ${decorating ? 'decorating' : ''} ${props.className ?? ''}`}>
      <div className="pixel-scroll" ref={frame}>
        <div className="pixel-stage" style={{ width: scene.w * zoom, height: scene.h * zoom }}>
          <div
            ref={worldEl}
            className="pixel-world"
            style={{ ...props.worldStyle, width: scene.w, height: scene.h, transform: `scale(${zoom})` }}
            onPointerMove={props.onPointerMove && ((e) => props.onPointerMove!(e, at(e)))}
            onClick={props.onClick && ((e) => props.onClick!(e, at(e)))}
          >
            {props.children}
          </div>
        </div>
      </div>
      <button type="button" className="pixel-zoom" onClick={() => setPicked(ZOOMS[(ZOOMS.indexOf(picked) + 1) % ZOOMS.length])} title="Zoom: the occupied area, the whole scene, 1×, 1.5×, 2×">
        🔍 {typeof picked === 'number' ? `${picked}×` : ZOOM_LABEL[picked]}
      </button>
    </div>
  );
}
