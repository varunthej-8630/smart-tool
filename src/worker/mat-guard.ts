/**
 * Minimal structural interface matching OpenCV.js heap-backed objects (`Mat`, `MatVector`, `CLAHE`, etc.).
 */
export interface DisposableCvObject {
  delete(): void;
}

export interface MatScope {
  track<T extends DisposableCvObject>(obj: T): T;
  readonly count: number;
  releaseAll(): void;
}

/**
 * Tracks all allocated OpenCV WASM objects and guarantees reverse-order cleanup
 * even when exceptions occur inside processing steps.
 */
export function createMatScope(): MatScope {
  const stack: DisposableCvObject[] = [];
  let released = false;

  return {
    track<T extends DisposableCvObject>(obj: T): T {
      if (released) {
        obj.delete();
        throw new Error('Cannot track OpenCV object on a released MatScope.');
      }
      stack.push(obj);
      return obj;
    },
    get count(): number {
      return stack.length;
    },
    releaseAll(): void {
      released = true;
      for (let i = stack.length - 1; i >= 0; i--) {
        try {
          stack[i]?.delete();
        } catch {
          // Best-effort cleanup so subsequent handles are still freed.
        }
      }
      stack.length = 0;
    },
  };
}

export function withMatScope<T>(fn: (scope: MatScope) => T): T {
  const scope = createMatScope();
  try {
    return fn(scope);
  } finally {
    scope.releaseAll();
  }
}
