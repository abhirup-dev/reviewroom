// PR descriptions use the same diagram controls as the review. Only web links work in the hub.
import { MermaidElement } from '../kernel/mermaid';

if (!customElements.get('rr-mermaid')) customElements.define('rr-mermaid', MermaidElement);
