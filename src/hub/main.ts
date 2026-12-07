// The hub page's entry (dist/hub.js, served at /): theme, the update flow, then the app (app.ts).
import '../kernel/install'; // first: it listens for Chrome's install prompt
import { mountTooltips } from '../kernel/tooltip';
import { syncThemeColor } from '../kernel/dom';
import { startUpdates } from '../kernel/pwa';
import { markScrolling } from '../kernel/scrollbars';
import { startApp } from './app';
import './mermaid'; // a PR description's diagrams

// the theme follows the system
const dark = matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => {
  const t = dark.matches ? 'dark' : 'light';
  document.documentElement.dataset.rrTheme = t;
  document.documentElement.style.colorScheme = t;
  syncThemeColor();
};
applyTheme();
dark.addEventListener('change', applyTheme);

mountTooltips();
markScrolling();
startUpdates(import.meta.url);
const root = document.createElement('div');
root.className = 'rr-root rr-hb';
document.body.append(root);
startApp(root);
void import('./ui'); // the ui-sdk elements, after the first paint (ui.ts)
