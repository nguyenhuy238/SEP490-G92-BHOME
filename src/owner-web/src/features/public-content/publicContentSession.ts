import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  type SetStateAction,
} from 'react';

export interface PublicContentDraft {
  baseVersion?: number;
  description: string;
  amenities: string;
  phone: string;
  email: string;
  price: string;
  photoOrder: number[];
}

export class PublicContentAction {
  readonly state = new SessionCell({ busy: false, error: '', notice: '' }, (value) => value.busy);
  readonly keys = new Map<string, string>();
  readonly completed = new Set<string>();
}

// In-memory state is owned by the authenticated PortalScope. It must never
// survive an account, session or role change or be written to browser storage.
class SessionCell<T> {
  private readonly listeners = new Set<() => void>();

  constructor(
    private value: T,
    private readonly pending: (value: T) => boolean,
  ) {}

  readonly getSnapshot = () => this.value;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly set = (next: SetStateAction<T>) => {
    const value = typeof next === 'function' ? (next as (previous: T) => T)(this.value) : next;
    if (Object.is(value, this.value)) return;
    this.value = value;
    this.listeners.forEach((listener) => listener());
  };

  hasPendingWork() {
    return this.pending(this.value);
  }
}

export class PublicContentSession {
  readonly drafts = new Map<string, PublicContentDraft>();
  private readonly cells = new Map<string, SessionCell<unknown>>();
  private readonly actions = new Map<string, PublicContentAction>();

  constructor(readonly isCurrent: () => boolean = () => true) {}

  cell<T>(key: string, initial: T, pending: (value: T) => boolean = () => false) {
    const existing = this.cells.get(key);
    if (existing) return existing as unknown as SessionCell<T>;
    const cell = new SessionCell(initial, pending);
    this.cells.set(key, cell as unknown as SessionCell<unknown>);
    return cell;
  }

  hasPendingWork() {
    return (
      this.drafts.size > 0 ||
      [...this.cells.values()].some((cell) => cell.hasPendingWork()) ||
      [...this.actions.values()].some((action) => action.state.hasPendingWork())
    );
  }

  action(key: string) {
    let action = this.actions.get(key);
    if (!action) {
      action = new PublicContentAction();
      this.actions.set(key, action);
    }
    return action;
  }
}

export const PublicContentSessionContext = createContext<PublicContentSession | null>(null);

export function usePublicContentSession() {
  const shared = useContext(PublicContentSessionContext);
  const [local] = useState(() => new PublicContentSession());
  return shared ?? local;
}

// A stable key belongs to a keyed page/editor, not a different room or type.
// Callbacks can update the same cell even while its route is unmounted.
export function usePublicSessionValue<T>(
  session: PublicContentSession,
  key: string,
  initial: T,
  pending?: (value: T) => boolean,
) {
  const [cell] = useState(() => session.cell(key, initial, pending));
  return [useSyncExternalStore(cell.subscribe, cell.getSnapshot), cell.set] as const;
}
