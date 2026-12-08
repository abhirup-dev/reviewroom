# Phone setup

**Experimental.** The Reviewroom hub listens on loopback. To reach it from a phone,
use an HTTPS proxy that restricts access to the reviewer.

On the host running Reviewroom, sign in to Tailscale and enable HTTPS certificates
for your tailnet. From a built Reviewroom source checkout, run:

```bash
bun run setup-phone
```

The script exposes the hub on the tailnet at port 4847, saves that address as the
public origin, and restarts the hub. If Portless is available, the script also
adds a local alias. Open the address it prints on a phone connected to the same
tailnet. To install the web app, use **More › Install app** or, on iOS, Safari’s
**Share › Add to Home Screen**.

If you use another HTTPS proxy, forward it to the loopback hub and configure the
proxy’s address with `reviewroom hub serve --public-origin <https origin>`.
Restart a running hub to apply the change. Keep the origin stable after installing
the web app. Anyone your proxy lets through can read and write every running review.
See the [security model](../../docs/adr/0001-phone-origin.md#security-model) and
[review state](../../docs/review-state.md).
