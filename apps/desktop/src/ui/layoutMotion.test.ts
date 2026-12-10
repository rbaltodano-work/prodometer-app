// jsdom lays nothing out and has no Web Animations, so these tests give every element the
// layout its data-y and data-h attributes say, and record the animations asked for.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startLayoutMotion } from './layoutMotion';

interface Call {
  el: Element;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
}

let calls: Call[] = [];
let stop: () => void = () => undefined;
const restore: Array<() => void> = [];

function stub<T extends object>(target: T, key: string, descriptor: PropertyDescriptor) {
  const before = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, ...descriptor });
  restore.push(() => (before ? Object.defineProperty(target, key, before) : delete (target as Record<string, unknown>)[key]));
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function item(y: number, h = 10, text = '') {
  const el = document.createElement('li');
  el.dataset.y = String(y);
  el.dataset.h = String(h);
  el.textContent = text;
  return el;
}

function set(el: HTMLElement, y: number, h?: number) {
  el.dataset.y = String(y);
  if (h !== undefined) el.dataset.h = String(h);
}

beforeEach(() => {
  calls = [];
  const proto = HTMLElement.prototype;
  stub(proto, 'offsetTop', { get: (function (this: HTMLElement) { return Number(this.dataset.y ?? 0); }) });
  stub(proto, 'offsetLeft', { get: () => 0 });
  stub(proto, 'offsetWidth', { get: () => 100 });
  stub(proto, 'offsetHeight', { get: (function (this: HTMLElement) { return Number(this.dataset.h ?? 0); }) });
  stub(proto, 'offsetParent', { get: (function (this: HTMLElement) { return this === document.body ? null : document.body; }) });
  stub(Element.prototype, 'getAnimations', { value: () => [] });
  stub(Element.prototype, 'animate', {
    value: function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      calls.push({ el: this, keyframes, options });
      return { cancel() {}, finish() {}, playState: 'running', currentTime: 0, onfinish: null, oncancel: null } as unknown as Animation;
    },
  });
  stub(globalThis, 'ResizeObserver', {
    value: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
});

afterEach(() => {
  stop();
  document.body.innerHTML = '';
  while (restore.length) restore.pop()?.();
});

function list(...items: HTMLElement[]) {
  const ul = document.createElement('ul');
  ul.className = 'rows';
  ul.dataset.h = String(items.length * 10);
  ul.append(...items);
  document.body.append(ul);
  return ul;
}

describe('layout motion', () => {
  it('slides the rows that moved, fades out the removed one and shrinks the list', async () => {
    const [a, b, c] = [item(0, 10, 'a'), item(10, 10, 'b'), item(20, 10, 'c')];
    const ul = list(a, b, c);
    stop = startLayoutMotion(document.body);

    a.remove();
    set(b, 0);
    set(c, 10);
    ul.dataset.h = '20';
    await flush();

    const slides = calls.filter((call) => call.options.composite === 'add');
    expect(slides.map((call) => call.el)).toEqual([b, c]);
    expect(slides[0]?.keyframes[0]).toEqual({ translate: '0px 10px' });

    const ghost = calls.find((call) => call.el === a);
    expect(ghost?.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(a.parentElement).toBe(ul);
    expect(a.hasAttribute('data-layout-ghost')).toBe(true);
    expect(a.getAttribute('aria-hidden')).toBe('true');
    expect(a.style.position).toBe('absolute');

    const height = calls.find((call) => call.el === ul);
    expect(height?.keyframes.map((k) => k.height)).toEqual(['30px', '20px']);
  });

  it('fades and raises a new row in', async () => {
    const ul = list(item(0));
    stop = startLayoutMotion(document.body);

    const added = item(10);
    ul.append(added);
    ul.dataset.h = '20';
    await flush();

    const entrance = calls.filter((call) => call.el === added);
    expect(entrance.map((call) => call.keyframes[0])).toEqual([{ opacity: 0 }, { translate: '0px 6px' }]);
  });

  it('leaves alone anything inside data-layout="none"', async () => {
    const holder = document.createElement('div');
    holder.dataset.layout = 'none';
    document.body.append(holder);
    const [a, b] = [item(0), item(10)];
    const ul = document.createElement('ul');
    ul.className = 'rows';
    ul.append(a, b);
    holder.append(ul);
    stop = startLayoutMotion(document.body);

    b.remove();
    set(a, 0);
    ul.prepend(b);
    set(a, 10);
    await flush();

    expect(calls).toEqual([]);
  });

  it('does not animate what arrives with a new page', async () => {
    stop = startLayoutMotion(document.body);
    list(item(0), item(10));
    await flush();
    expect(calls).toEqual([]);
  });
});
