// <rr-mermaid> in the hub: a PR description's ```mermaid blocks (kernel/markdown) drawn as in a review, without the
// review's extras (rr: links, expand). The renderer loads with the first diagram.
import { h } from '../kernel/dom';

class HubMermaid extends HTMLElement {
  private done?: () => void;
  connectedCallback() {
    if (this.done) return;
    const source = (this.dataset.src ?? this.textContent ?? '').trim();
    this.dataset.src = source;
    const diagram = h('div', { class: 'rr-mermaid__diagram', role: 'img', 'aria-label': 'Mermaid diagram' }, h('div', { class: 'rr-muted', role: 'status' }, 'Rendering diagram…'));
    this.replaceChildren(diagram, h('details', { class: 'rr-mermaid__source' }, h('summary', null, 'Diagram source'), h('pre', null, h('code', null, source))));
    this.done = () => {};
    void import('../kernel/diagram').then(async ({ mountDiagram }) => {
      const mounted = await mountDiagram(diagram, source, undefined, { allowLink: (ref) => /^https?:/i.test(ref) });
      if (!this.isConnected) return mounted.destroy();
      this.done = () => mounted.destroy();
    }).catch(() => diagram.replaceChildren(h('div', { class: 'rr-muted', role: 'status' }, 'Diagram could not be rendered. Expand Diagram source to inspect it.')));
  }
  disconnectedCallback() {
    this.done?.();
    this.done = undefined;
  }
}

if (!customElements.get('rr-mermaid')) customElements.define('rr-mermaid', HubMermaid);
