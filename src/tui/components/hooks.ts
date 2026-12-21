import type { Renderable } from '@opentui/core';
import { useRenderer } from '@opentui/react';
import { type RefObject, useEffect, useState } from 'react';

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function useKeepFocus(ref: RefObject<Renderable | null>, active = true): void {
  const renderer = useRenderer();
  useEffect(() => {
    if (!active) return;
    const keepFocus = (focused: Renderable | null) => {
      const target = ref.current;
      if (!target || focused === target || target.isDestroyed) return;
      queueMicrotask(() => {
        if (!target.isDestroyed) target.focus();
      });
    };
    keepFocus(renderer.currentFocusedRenderable);
    renderer.on('focused_renderable', keepFocus);
    return () => {
      renderer.off('focused_renderable', keepFocus);
    };
  }, [active, renderer, ref]);
}
