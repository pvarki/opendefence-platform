import type { User } from "../api";
import type { Derived } from "../paths";

// What the one open net shows below its member chips; { last } is the guard before removing the last member
export type Mode = "view" | "picker" | "subnet" | "remove" | { last: string };

// key is 'u:<channel id>' for a unit net or 'm:<mission name>' for a mission
export interface Open {
  key: string;
  mode: Mode;
}

// Runs one admin request. Only the control whose key is pending is disabled; resolves true on success.
export type Run = <T>(
  key: string,
  call: () => Promise<T>,
  onOk?: (result: T) => void,
) => Promise<boolean>;

export interface TreeCtx {
  derived: Derived;
  users: User[];
  open: Open | null;
  toggleOpen: (key: string) => void;
  setMode: (mode: Mode) => void;
  close: () => void;
  run: Run;
  pending: Set<string>;
  searching: boolean;
  isExpanded: (id: number) => boolean;
  setExpanded: (id: number, expanded: boolean) => void;
  // Asks the net's row to take focus once it is rendered (a new net, or where focus goes after a removal)
  focusRow: (id: number | null) => void;
  // Called by each row after rendering: true once for the row that was asked for, which then takes focus
  takeFocus: (id: number) => boolean;
}
