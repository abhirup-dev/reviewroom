// Markdown for comments and agent replies.
//   [label](rr:code/pkg/x.go#L45-54)   -> inline chip (<rr-ref>)
//   ![caption](rr:doc/request-path)    -> mini preview embed (<rr-embed>)
//   a line that is only `rr:...`          -> embed
//   :shortcode:                           -> emoji (GitHub's)
// Everything is sanitised: thread bodies come from files anyone can edit.
import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import { markedEmoji } from 'marked-emoji';
import { githubEmoji } from './emoji' with { type: 'macro' };
import { looksLikeRef, parseRef, REF_TYPES, trimLink } from './refs/refs.shared';

const md = new Marked(markedEmoji({ emojis: githubEmoji(), renderer: (t) => t.emoji })); // :tada: as on GitHub

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const REF_TYPE_ALT = REF_TYPES.join('|');
const INLINE_REF = new RegExp(`^(rr:(?:${REF_TYPE_ALT})/[^\\s"'<>\`)\\]]+)`);
const INLINE_REF_START = new RegExp(`\\brr:(?:${REF_TYPE_ALT})/`);
const INLINE_TRAILING = /[.,;:!?\u2026]+$/;
const validInlineRef = (raw: string) => !/[<>\s]/.test(raw) && !raw.endsWith('/') && !!parseRef(raw);
let linkDepth = 0;

md.use({
  extensions: [
    {
      name: 'rrEmbed',
      level: 'block',
      start: (src) => src.match(/^ {0,3}rr:/m)?.index,
      tokenizer(src) {
        const m = /^ {0,3}(rr:\S+)[ \t]*(?:\n+|$)/.exec(src);
        if (m) return { type: 'rrEmbed', raw: m[0], ref: m[1] };
      },
      renderer: (t) => `<rr-embed ref="${esc(t.ref)}"></rr-embed>\n`,
    },
    {
      name: 'rrRef',
      level: 'inline',
      start: (src) => src.match(INLINE_REF_START)?.index,
      tokenizer(src) {
        const m = INLINE_REF.exec(src);
        if (!m) return;
        const ref = trimLink(m[1]).replace(INLINE_TRAILING, '');
        if (validInlineRef(ref)) return { type: 'rrRef', raw: ref, ref };
      },
      renderer: (t) => (linkDepth > 0 ? esc(t.raw) : `<rr-ref ref="${esc(t.ref)}"></rr-ref>`),
    },
  ],
  // anything that isn't an rr: link falls through (false) to marked's own renderer
  renderer: {
    code(token) {
      return token.lang?.trim().split(/\s+/)[0].toLowerCase() === 'mermaid' && `<rr-mermaid>${esc(token.text)}</rr-mermaid>\n`;
    },
    codespan(token) {
      if (linkDepth > 0) return false;
      const raw = token.text.trim();
      return validInlineRef(raw) && `<rr-ref ref="${esc(raw)}"></rr-ref>`;
    },
    link(token) {
      linkDepth++;
      try {
        const label = this.parser.parseInline(token.tokens);
        if (looksLikeRef(token.href)) return `<rr-ref ref="${esc(token.href)}">${label}</rr-ref>`;
        const title = token.title ? ` title="${esc(token.title)}"` : '';
        return `<a href="${esc(token.href)}"${title}>${label}</a>`;
      } finally {
        linkDepth--;
      }
    },
    image(token) {
      return looksLikeRef(token.href) && `<rr-embed ref="${esc(token.href)}" caption="${esc(token.text)}"></rr-embed>`;
    },
  },
});

// links leave the review page; rr: links stay in it
DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'A' && !looksLikeRef(n.getAttribute('href'))) {
    n.setAttribute('target', '_blank');
    n.setAttribute('rel', 'noopener');
  }
});

export function renderMarkdown(src: string, { breaks = false } = {}): string {
  return DOMPurify.sanitize(md.parse(src, { async: false, breaks }), {
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|rr):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
    // only the elements markdown emits: a body from GitHub must not plant working <rr-check>s and the like
    CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^rr-(ref|embed|mermaid)$/, attributeNameCheck: /^(ref|caption)$/, allowCustomizedBuiltInElements: false },
  });
}

/** Author HTML from outside this machine (a walkthrough pulled from a PR): display-only. Text formatting, links
 *  (http(s) or rr:) and the walkthrough's own elements stay; no styles, forms, media or remote loads, not <rr-check>
 *  (it changes review state) nor <rr-markdown> (its markdown sanitizer lets images through). */
export function sanitizeProse(html: string): string {
  return DOMPurify.sanitize(html, {
    // body: the parse root DOMPurify wraps the fragment in
    ALLOWED_TAGS: ['body', 'p', 'br', 'hr', 'span', 'div', 'a', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup', 'code', 'kbd', 'pre', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'details', 'summary'],
    // listed here (not only as a custom element's) so `ref` is URL-checked too
    ALLOWED_ATTR: ['href', 'ref', 'title', 'class'],
    // other allowed attributes are checked as URLs: plain words for these, only http(s)/rr: for href and ref
    ADD_URI_SAFE_ATTR: ['caption', 'kind', 'lang'],
    ALLOWED_URI_REGEXP: /^(?:https?|rr):/i,
    CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^rr-(ref|embed|code|callout|mermaid)$/, attributeNameCheck: /^(ref|caption|kind|lang|title)$/, allowCustomizedBuiltInElements: false },
  });
}

/** What `sanitizeProse` takes out of `html`: `<script>`, `onclick on <a>`, … (once each). */
export function proseRemoved(html: string): string[] {
  sanitizeProse(html);
  return [...new Set(DOMPurify.removed.map((r) => ('element' in r ? `<${r.element.nodeName.toLowerCase()}>` : `${r.attribute?.name} on <${r.from.nodeName.toLowerCase()}>`)))];
}

export function plainExcerpt(src: string, n = 90): string {
  const s = src
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/<\/?[a-z][^>]*>/gi, '') // HTML in a comment (bots badge theirs with <picture>): its text only
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/(\*\*|__|`|^#+\s*|^>\s*)/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
