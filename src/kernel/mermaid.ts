import { h, icon } from './dom';
import { modalFrame } from './dialog';

const readLink = (link: Element | null) => link?.getAttribute('href') ?? link?.getAttribute('xlink:href');

/** Decorate each linked node after Pele lays it out. The badge is part of the node's existing link. */
function badgeDiagramLinks(diagram: HTMLElement) {
  const ns = 'http://www.w3.org/2000/svg';
  for (const link of diagram.querySelectorAll<SVGAElement>('svg a')) {
    if (!readLink(link) || link.querySelector('.rr-mermaid__link-badge')) continue;
    const { x, y, width, height } = link.getBBox();
    if (!width || !height) continue; // the diagram can be inside closed details
    const badge = document.createElementNS(ns, 'g');
    badge.classList.add('rr-mermaid__link-badge');
    badge.setAttribute('aria-hidden', 'true');
    badge.setAttribute('transform', `translate(${x + width - 5},${y + 6})`);
    // Use paths so Pele's rect/circle/ellipse/polygon node styles do not recolour the badge.
    const disc = document.createElementNS(ns, 'path');
    disc.setAttribute('d', 'M-8 0a8 8 0 1 0 16 0a8 8 0 1 0-16 0Z');
    const arrow = document.createElementNS(ns, 'path');
    arrow.setAttribute('d', 'M-3 3L3-3M-1.25-3H3v4.25');
    badge.append(disc, arrow);
    link.append(badge);
  }
}

export class MermaidElement extends HTMLElement {
  protected allowLink(ref: string) { return /^https?:/i.test(ref); }
  protected openReviewLink(_ref: string) { return false; }
  protected canExpand() { return true; }
  protected naturalLayout() { return false; }
  private generation = 0;
  private mounted?: Awaited<ReturnType<typeof import('./diagram').mountDiagram>>;
  constructor() {
    super();
    // a `click N "rr:…"` statement opens the code like any rr: link
    this.addEventListener('click', (e) => {
      const ref = readLink(e.target instanceof Element ? e.target.closest('a') : null);
      if (!ref?.startsWith('rr:') || !this.openReviewLink(ref)) return;
      e.preventDefault();
      e.stopPropagation();
    });
  }
  connectedCallback() {
    if (this.mounted) return;
    const generation = ++this.generation;
    const source = (this.dataset.src ?? this.textContent ?? '').trim(); // indented authoring leaves a blank last line some types reject
    this.dataset.src = source;
    const diagram = h('div', { class: 'rr-mermaid__diagram', role: 'img', 'aria-label': 'Mermaid diagram', 'aria-busy': 'true' });
    const status = h('div', { class: 'rr-muted', role: 'status' }, 'Rendering diagram…');
    diagram.append(status);
    const max = this.hasAttribute('data-max');
    const expand = !max && this.canExpand() && h('button', { class: 'rr-icon-btn', type: 'button', disabled: true, title: 'Expand diagram', 'aria-label': 'Expand diagram', onclick: () => maximizeDiagram(this, source) }, icon('maximize', 16));
    const showSource = h('button', { class: 'rr-icon-btn', type: 'button', title: 'View diagram source', 'aria-label': 'View diagram source', onclick: () => {
      const code = h('pre', { class: 'rr-mermaid-source__code', tabindex: '0' }, h('code', null, source));
      modalFrame({ title: 'Diagram source', class: 'rr-mermaid-source', wide: true, body: [code] }).showModal();
    } }, icon('code', 16));
    this.replaceChildren(diagram);
    if (!max) this.append(h('div', { class: 'rr-mermaid__tools', role: 'group', 'aria-label': 'Diagram controls' }, showSource, expand));
    void import('./diagram').then(async ({ mountDiagram }) => {
      if (generation !== this.generation || !this.isConnected) return;
      const mounted = await mountDiagram(diagram, source, () => {
        badgeDiagramLinks(diagram);
        if (expand) expand.disabled = !diagram.querySelector('svg');
        this.dispatchEvent(new Event('rr-mermaid:ready', { bubbles: true }));
      }, { natural: max || this.naturalLayout(), zoomable: max, allowLink: ref => this.allowLink(ref) });
      if (generation !== this.generation || !this.isConnected) { mounted.destroy(); return; }
      this.mounted = mounted;
      diagram.setAttribute('aria-busy', 'false');
      if (mounted.error) this.failed(mounted.error); // Pele draws its own error message in place of the diagram
    }).catch((e) => {
      if (generation !== this.generation) return;
      this.failed(e);
      diagram.replaceChildren(h('div', { class: 'rr-muted', role: 'status' }, 'Diagram could not be rendered. Use the source button to inspect it.'));
      diagram.setAttribute('aria-busy', 'false');
    });
  }
  /** A console error, so `reviewroom shot` and `slide-lint` report the broken diagram (the reviewer sees it broken too). */
  private failed(e: unknown) {
    console.error(`rr-mermaid${this.id ? '#' + this.id : ''}: the diagram could not be rendered: ${e instanceof Error ? e.message : String(e)}`);
  }
  /** Audit at the current width without waiting for Pele's ResizeObserver -> animation-frame redraw. */
  refreshForAudit() {
    this.mounted?.refresh();
  }
  disconnectedCallback() {
    queueMicrotask(() => {
      if (this.isConnected) return;
      this.generation++;
      this.mounted?.destroy();
      this.mounted = undefined;
    });
  }
}

/** The diagram alone in a dialog, at its own layout, zoomable. Escape, Close or (phone) Back closes it; so does
 *  following one of its rr: links, which then opens the code. */
function maximizeDiagram(from: HTMLElement, source: string) {
  const copy = h('rr-mermaid', { class: from.className, 'data-max': '', 'data-src': source });
  const box = modalFrame({ title: 'Diagram', wide: true, class: 'rr-mermaid-max', bodyClass: 'rr-mermaid-max__body', body: [copy] });
  box.addEventListener('click', (e) => e.target instanceof Element && readLink(e.target.closest('a'))?.startsWith('rr:') && box.close(), true);
  box.showModal();
  box.focus(); // focus the diagram dialog itself instead of its Close button
}
