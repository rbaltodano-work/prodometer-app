// Lets a modal <dialog> play its exit after React has already removed it.
//
// A dialog's parents unmount it from many places (Save, Cancel, Escape, the backdrop), so the
// dialog cannot hold itself mounted. Instead, as it unmounts, a copy of what was on screen is
// shown on top and plays the entrance backwards (.leaving in base.css), then removes itself.
// The copy is inert: it shows the dialog going, nothing more.

/** A little longer than --duration-popup, so a missed animationend never leaves the copy up. */
const GIVE_UP_MILLIS = 600;

/** The typed values are properties, not attributes, so cloneNode does not carry them over. */
function copyValues(from: HTMLElement, to: HTMLElement): void {
  const sources = from.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');
  const targets = to.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');
  sources.forEach((source, index) => {
    const target = targets[index];
    if (!target) return;
    if (source instanceof HTMLInputElement && target instanceof HTMLInputElement && (source.type === 'checkbox' || source.type === 'radio')) target.checked = source.checked;
    else target.value = source.value;
  });
}

/** Shows `element`, which has just been removed from the page, leaving. Does nothing without motion. */
export function playDialogExit(element: HTMLDialogElement): void {
  if (typeof element.showModal !== 'function') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

  const ghost = element.cloneNode(true) as HTMLDialogElement;
  copyValues(element, ghost);
  ghost.removeAttribute('open');
  ghost.removeAttribute('id');
  ghost.classList.add('leaving');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  document.body.appendChild(ghost);

  let timer = 0;
  const remove = () => {
    window.clearTimeout(timer);
    ghost.remove();
  };
  ghost.addEventListener('animationend', (event) => {
    if (event.target === ghost) remove();
  });
  timer = window.setTimeout(remove, GIVE_UP_MILLIS);

  try {
    ghost.showModal();
  } catch {
    remove();
  }
}
