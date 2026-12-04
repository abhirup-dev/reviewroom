// The new hub page's entry (dist/hub-next.js, served at /next): theme, the update flow, then the app (app.ts).
import '../../kernel/install'; // first: it listens for Chrome's install prompt
import { mountTooltips } from '../../kernel/tooltip';
import { startUpdates } from '../../kernel/pwa';
import { startApp } from './app';

// the theme follows the system, as on the old page
const dark = matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => {
  const t = dark.matches ? 'dark' : 'light';
  document.documentElement.dataset.rrTheme = t;
  document.documentElement.style.colorScheme = t;
};
applyTheme();
dark.addEventListener('change', applyTheme);

mountTooltips();
startUpdates(import.meta.url);
const root = document.createElement('div');
root.className = 'rr-root rr-hb';
document.body.append(root);
startApp(root);
void import('./ui'); // the ui-sdk elements, after the first paint (ui.ts)
