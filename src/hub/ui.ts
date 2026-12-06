// The ui-sdk elements the hub uses: menus (the Review button's), segmented controls (group by, a repo's rule) and
// switches (Track). Loaded as its own chunk after the first paint (main.ts): ui-sdk's core is the page's largest
// dependency, and its custom elements upgrade in place once defined, so a view can render them before this arrives.
import '@ui-sdk/web/menu';
import '@ui-sdk/web/popover';
import '@ui-sdk/web/segmented-control';
import '@ui-sdk/web/switch';
