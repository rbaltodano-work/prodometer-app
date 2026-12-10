// A short burst of confetti from an element, for a task that has just been completed.
//
// Each piece is a small physics simulation rather than a fixed path: it is thrown up and out,
// air drag slows it quickly to a gentle terminal speed, gravity pulls it down, and it sways
// side to side and flips over as it falls, the way paper does. Pieces are plain elements,
// moved each frame and removed when they finish, so nothing is left behind. Colours come
// from the style tokens, and nothing happens when the person has asked for reduced motion.

const COLOURS = ['--accent-fill', '--status-ok', '--status-attention', '--status-review', '--status-blocked'];
const SHAPES = ['strip', 'strip', 'strip', 'square', 'circle'] as const;
const PIECES = 90;

const GRAVITY = 1100; // px/s²
const FADE = 0.6; // seconds at the end of a piece's life spent fading out

interface Piece {
  el: HTMLElement;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** How strongly the air slows this piece, per second. Gravity / drag is its falling speed. */
  drag: number;
  spin: number;
  angle: number;
  flip: number;
  flipSpeed: number;
  sway: number;
  swaySpeed: number;
  swayForce: number;
  age: number;
  life: number;
}

function between(low: number, high: number): number {
  return low + Math.random() * (high - low);
}

/** A rounded rectangle as SVG path commands. */
function roundedRect(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  return (
    `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}` +
    `V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}` +
    `H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}` +
    `V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
  );
}

/**
 * Clips the layer so the confetti is hidden wherever one of `front` is drawn, which puts it
 * behind those elements while it stays in front of everything else. Each element is only cut
 * out where it can be seen inside `bounds` (the scrolling board), so a card scrolled out of
 * view doesn't leave a hole. Read every frame, because cards glide into place after a drop.
 */
function clipBehind(layer: HTMLElement, front: Element[], bounds: Element | null) {
  if (front.length === 0) {
    layer.style.clipPath = '';
    return;
  }
  const view = bounds?.getBoundingClientRect();
  let path = `M0 0H${window.innerWidth}V${window.innerHeight}H0Z`;
  for (const el of front) {
    const r = el.getBoundingClientRect();
    const left = view ? Math.max(r.left, view.left) : r.left;
    const top = view ? Math.max(r.top, view.top) : r.top;
    const right = view ? Math.min(r.right, view.right) : r.right;
    const bottom = view ? Math.min(r.bottom, view.bottom) : r.bottom;
    if (right <= left || bottom <= top) continue;
    const radius = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    path += roundedRect(left, top, right - left, bottom - top, radius);
  }
  layer.style.clipPath = `path(evenodd, '${path}')`;
}

export interface ConfettiOptions {
  /** Elements the confetti passes behind, such as the cards on the board. Read every frame. */
  behind?: () => Element[];
  /** The visible area those elements are clipped to, such as a scrolling container. */
  within?: () => Element | null;
}

export function confettiFrom(source: Element | null, options: ConfettiOptions = {}): void {
  if (!source) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

  const rect = source.getBoundingClientRect();
  const style = getComputedStyle(document.documentElement);
  const colours = COLOURS.map((name) => style.getPropertyValue(name).trim()).filter(Boolean);
  if (colours.length === 0) return;

  const layer = document.createElement('div');
  layer.className = 'confetti-layer';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);

  const pieces: Piece[] = [];
  for (let i = 0; i < PIECES; i += 1) {
    const el = document.createElement('span');
    el.className = 'confetti-piece';
    el.dataset.shape = SHAPES[Math.floor(Math.random() * SHAPES.length)];
    el.style.background = colours[i % colours.length] ?? '';
    // Hidden until the first frame places it, so it never shows at the window's corner.
    el.style.opacity = '0';
    layer.append(el);

    // Thrown up and outward from across the card, mostly upward, some much harder than others.
    const angle = -Math.PI / 2 + between(-1.05, 1.05);
    const speed = between(500, 1400);
    pieces.push({
      el,
      x: rect.left + rect.width / 2 + between(-0.35, 0.35) * rect.width,
      y: rect.top + rect.height / 2 + between(-0.25, 0.25) * rect.height,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      drag: between(2.2, 3.6),
      spin: between(-540, 540),
      angle: between(0, 360),
      flip: between(0, Math.PI * 2),
      flipSpeed: between(5, 14),
      sway: between(0, Math.PI * 2),
      swaySpeed: between(3, 6),
      swayForce: between(250, 600),
      age: 0,
      life: between(2.4, 3.6),
    });
  }

  let last = performance.now();
  let alive = pieces.length;

  function step(now: number) {
    // Clamp the step so a frame missed while the window was hidden doesn't fling pieces away.
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    const bottom = window.innerHeight + 40;
    if (options.behind) clipBehind(layer, options.behind(), options.within?.() ?? null);

    for (const p of pieces) {
      if (p.age >= p.life) continue;
      p.age += dt;

      // Air drag, then gravity, then a side-to-side push that reverses as the piece sways.
      const slow = Math.exp(-p.drag * dt);
      p.vx *= slow;
      p.vy *= slow;
      p.vy += GRAVITY * dt;
      p.sway += p.swaySpeed * dt;
      p.vx += Math.sin(p.sway) * p.swayForce * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      p.angle += p.spin * dt;
      p.flip += p.flipSpeed * dt;

      if (p.y > bottom) p.age = p.life;
      if (p.age >= p.life) {
        p.el.remove();
        alive -= 1;
        continue;
      }

      // Flipping over shows the piece edge-on, then its back, which catches the light less.
      const facing = Math.cos(p.flip);
      const opacity = Math.min(1, (p.life - p.age) / FADE);
      p.el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) rotate(${p.angle}deg) scaleY(${facing})`;
      p.el.style.opacity = String(opacity);
      p.el.style.filter = facing < 0 ? 'brightness(0.8)' : '';
    }

    if (alive > 0) requestAnimationFrame(step);
    else layer.remove();
  }

  requestAnimationFrame(step);
}
