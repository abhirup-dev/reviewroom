import { useLayoutEffect, useRef } from 'react';
import { menuItem, popMenu } from '../kernel/menus';
import type { AssistantChat, AssistantState } from './chat';
import { Effort, inheritedEffort, modelGroups, type AssistantModel } from './preferences.shared';

export function Pickers({ state, service, busy }: { state: AssistantState; service: AssistantChat; busy: boolean }) {
  const { models = [], preferences = {}, defaults = {} } = state;
  const codex = state.harness === 'codex';
  const fallback = codex && defaults.model === 'default' ? models.find((m) => m.current)?.value : defaults.model;
  const selected = preferences.model ?? fallback ?? state.model;
  const active = models.find((m) => m.value === selected);
  const levels = active?.efforts ?? [];
  const inherited = inheritedEffort(active, defaults.effort);
  const defaultLabel = inherited ? `Default · ${inherited}` : 'Auto';
  const disabled = busy || !state.connected || state.saving || state.paused || !models.length;
  const groups = codex ? [] : modelGroups(models, state.families);
  const close = useRef<() => void>(undefined);
  useLayoutEffect(() => () => close.current?.(), [disabled, selected, preferences.effort, state.models]);

  function open(anchor: HTMLButtonElement, rows: HTMLElement[]) {
    close.current = popMenu(anchor, () => rows, { placement: 'top-start' });
  }

  function modelItem(model: AssistantModel) {
    const isDefault = model.value === fallback;
    return menuItem(model.displayName, () => {
      const effort = preferences.effort && model.efforts.includes(preferences.effort) ? preferences.effort : undefined;
      void service.choose({ model: isDefault ? undefined : model.value, effort });
    }, { checked: model.value === selected, hint: isDefault ? 'Default' : undefined });
  }

  function showModels(anchor: HTMLButtonElement) {
    if (codex) return open(anchor, models.map(modelItem));
    const rows = groups.map(({ latest }) => modelItem(latest));
    for (const { family, older } of groups) {
      if (older.length) rows.push(menuItem(`Older ${family} versions ▸`, () => open(anchor, older.map(modelItem)), {
        checked: older.some((m) => m.value === selected),
      }));
    }
    open(anchor, rows);
  }

  function showEfforts(anchor: HTMLButtonElement) {
    const item = (label: string, effort?: typeof preferences.effort) =>
      menuItem(label, () => void service.choose({ ...preferences, effort }), { checked: preferences.effort === effort });
    open(anchor, [item(defaultLabel), ...levels.map((level) => item(level, Effort.parse(level)))]);
  }

  return <>
    <button type="button" className="rr-input" aria-haspopup="menu" aria-label="Assistant model"
      title="Model for the next turn" disabled={disabled || (!codex && !groups.length)} onClick={(e) => showModels(e.currentTarget)}>
      {active?.displayName ?? selected} ▾
    </button>
    <button type="button" className="rr-input" aria-haspopup="menu" aria-label="Reasoning effort"
      title="Reasoning effort for the next turn" disabled={disabled || !levels.length} onClick={(e) => showEfforts(e.currentTarget)}>
      {preferences.effort ?? defaultLabel} ▾
    </button>
  </>;
}
