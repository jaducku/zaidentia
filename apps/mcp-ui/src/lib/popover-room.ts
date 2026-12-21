import { useCallback, useRef } from 'react';

/**
 * Keeps a popover inside the view. Hosts (Claude, ChatGPT) size an inline view to the height of its
 * document, and a popover is drawn outside the document flow (a Radix portal), so near the end of a
 * short view it would be cut off by the host's frame. While the popover is mounted this pads the end
 * of the page by as much as the popover sticks out, so the host grows the frame to fit it.
 *
 * Returns a ref callback for the popover's content element.
 */
export function usePopoverRoom<T extends HTMLElement>() {
  const cleanup = useRef<(() => void) | null>(null);
  return useCallback((el: T | null) => {
    cleanup.current?.();
    cleanup.current = null;
    if (!el) return;
    const body = document.body;
    const before = body.style.paddingBottom;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        body.style.paddingBottom = before;
        const end = el.getBoundingClientRect().bottom + window.scrollY + 12;
        const page = document.documentElement.scrollHeight;
        if (end > page) body.style.paddingBottom = `${Math.ceil(end - page)}px`;
      });
    };
    fit();
    // Radix positions the content after it mounts (a style change on its wrapper), and the content
    // can change size while open.
    const resize = new ResizeObserver(fit);
    resize.observe(el);
    const moved = new MutationObserver(fit);
    if (el.parentElement) moved.observe(el.parentElement, { attributes: true, attributeFilter: ['style'] });
    cleanup.current = () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      moved.disconnect();
      body.style.paddingBottom = before;
    };
  }, []);
}

/** Joins ref callbacks / ref objects into one ref callback. */
export function mergeRefs<T>(...refs: Array<React.Ref<T> | undefined>) {
  return (value: T | null) => {
    for (const ref of refs) {
      if (typeof ref === 'function') ref(value);
      else if (ref) (ref as React.RefObject<T | null>).current = value;
    }
  };
}
