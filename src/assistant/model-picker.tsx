import { useId, useLayoutEffect, useRef, useState } from 'react';
import { placeNear } from '../kernel/dom';
import type { AssistantState } from './chat';
import { modelGroups, type AssistantModel } from './preferences.shared';

export function ModelPicker({ state, disabled, choose }: { state: AssistantState; disabled: boolean; choose: (model?: string) => void }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [expanded, expand] = useState('');
  const codex = state.harness === 'codex';
  const groups = codex ? [] : modelGroups(state.models ?? [], state.families);
  const current = state.models?.find((m) => m.value === state.model);
  const locked = disabled || (!codex && !groups.length);
  const place = () => {
    if (trigger.current && menu.current?.matches(':popover-open')) void placeNear(trigger.current, menu.current, 'top-start', 6, 8);
  };
  useLayoutEffect(() => {
    if (locked) menu.current?.hidePopover();
    else place();
  }, [locked, expanded]);

  const option = (model: AssistantModel) => {
    const inherited = model.value === state.defaults?.model;
    return <button type="button" className="rr-menu__item" key={model.value} aria-pressed={model.value === state.model}
      onClick={() => {
        menu.current?.hidePopover();
        trigger.current?.focus();
        choose(inherited ? undefined : model.value);
      }}>
      <span className="rr-menu__check">{model.value === state.model ? '✓' : ''}</span>
      <span className="rr-menu__label">{model.displayName}</span>
      {inherited && <span className="rr-menu__hint">Default</span>}
    </button>;
  };
  return <>
    <button type="button" ref={trigger} className="rr-input rr-assistant__model" aria-label="Assistant model"
      title={`Model for the next turn · ${current?.displayName ?? state.model}`} disabled={locked} popoverTarget={id}>
      {current?.displayName ?? state.model} ▾
    </button>
    <div ref={menu} id={id} popover="auto" className="rr-menu rr-assistant__models" aria-label={codex ? 'Codex reviewer models' : 'Claude reviewer models'}
      onToggle={(event) => {
        if (event.currentTarget.matches(':popover-open')) place();
        else expand('');
      }}>
      {codex && state.models?.map(option)}
      {groups.map(({ family, latest, older }) => <div key={family}>
        <div className="rr-assistant__family">
          {option(latest)}
          {older.length > 0 && <button type="button" className="rr-menu__item" title={`Older ${family} versions`} aria-label={`Older ${family} versions`}
            aria-expanded={expanded === family} onClick={() => expand(expanded === family ? '' : family)}>
            {expanded === family ? '▾' : '▸'}
          </button>}
        </div>
        {expanded === family && <div className="rr-assistant__versions">{older.map(option)}</div>}
      </div>)}
    </div>
  </>;
}
