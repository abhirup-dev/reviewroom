// One registry drives the command palette and menus.
// Agents can add commands from their own scripts via rr.commands.register().
// No keyboard shortcuts: only ⌘K / ⌘P (Ctrl elsewhere) open the palette, and Esc closes or clears.

export interface Command {
  id: string;
  title: string;
  group?: string;
  /** Ignored: reviewroom has no shortcuts. Kept so reports that still pass it register as before. */
  keys?: string[];
  hint?: string;
  run: () => void;
  when?: () => boolean;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const modLabel = isMac ? '⌘' : 'Ctrl';

export class Commands {
  private list = new Map<string, Command>();
  /** true while a modal overlay owns the keyboard (the walkthrough playing): only the palette's chord runs */
  held: () => boolean = () => false;

  register(...cmds: Command[]) {
    for (const c of cmds) this.list.set(c.id, c);
    return () => cmds.forEach((c) => this.list.delete(c.id));
  }
  get(id: string) {
    return this.list.get(id);
  }
  run(id: string) {
    const c = this.list.get(id);
    if (c && (!c.when || c.when())) c.run();
  }
  all() {
    return [...this.list.values()].filter((c) => !c.when || c.when());
  }

  attach(root: Document | HTMLElement = document) {
    const listener = (ev: Event) => this.onKey(ev as KeyboardEvent);
    root.addEventListener('keydown', listener, true);
    return () => root.removeEventListener('keydown', listener, true);
  }

  private onKey(ev: KeyboardEvent) {
    const mod = isMac ? ev.metaKey : ev.ctrlKey;
    const k = ev.key.toLowerCase();
    let id: string | null = null;
    if (mod && !ev.shiftKey && !ev.altKey && (k === 'k' || k === 'p')) id = 'palette';
    else if (k === 'escape' && !mod) {
      const t = ev.composedPath()[0] as HTMLElement | undefined;
      const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      // open modal dialogs and menus close on Esc themselves: leave the key to the platform
      if (typing || this.held() || document.querySelector('dialog:modal, [popover=auto]:popover-open')) return;
      id = 'escape';
    }
    const c = id ? this.list.get(id) : undefined;
    if (!c || (c.when && !c.when())) return;
    ev.preventDefault();
    ev.stopPropagation();
    c.run();
  }
}
