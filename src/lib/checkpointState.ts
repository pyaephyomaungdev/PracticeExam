/**
 * Shared in-memory state for Quick Check checkpoints.
 *
 * The same checkpoint can be rendered in more than one place at once (inline in the chat and
 * inside the artifact preview modal). Keeping the answers in a keyed store, instead of local
 * component state, makes every instance show the same selections, eliminations and position.
 */
import { useCallback, useSyncExternalStore } from 'react';

export interface CheckpointState {
  /** Question index -> chosen option index. */
  selected: Record<number, number>;
  /** Question index -> option indexes crossed out. */
  eliminated: Record<number, number[]>;
  /** Current question index. */
  index: number;
}

const EMPTY: CheckpointState = { selected: {}, eliminated: {}, index: 0 };

const states = new Map<string, CheckpointState>();
const listeners = new Map<string, Set<() => void>>();

export function checkpointKey(title: string, prompts: string[]): string {
  return `${title}::${prompts.join('||')}`;
}

function getState(key: string): CheckpointState {
  return states.get(key) ?? EMPTY;
}

function setState(key: string, next: CheckpointState) {
  states.set(key, next);
  listeners.get(key)?.forEach((cb) => cb());
}

function subscribe(key: string, cb: () => void) {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
  };
}

/** Subscribes a component to a checkpoint's shared state and returns setter helpers. */
export function useCheckpointState(key: string) {
  const state = useSyncExternalStore(
    useCallback((cb) => subscribe(key, cb), [key]),
    () => getState(key),
    () => EMPTY
  );

  const update = useCallback(
    (patch: (prev: CheckpointState) => CheckpointState) => {
      setState(key, patch(getState(key)));
    },
    [key]
  );

  return { state, update };
}
