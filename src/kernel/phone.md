# Phone setup

**Experimental.** Phone access uses the Reviewroom hub over HTTPS.

On the host running Reviewroom, sign in to Tailscale and enable HTTPS certificates
for your tailnet. From a built Reviewroom source checkout, run:

```bash
bun run setup-phone
```

The script exposes the hub on the tailnet at port 4847, saves that address as the
public origin, and restarts the hub. Open the address it prints on a phone connected
to the same tailnet. To install the web app, use **More › Install app** or, on iOS,
Safari’s **Share › Add to Home Screen**.

If you use another HTTPS proxy, forward it to the loopback hub and configure the
proxy’s address with `reviewroom hub serve --public-origin <https origin>`. Keep the
origin stable after installing the web app. Anyone your proxy lets through can read
and write every running review. See [Review state](../../docs/review-state.md).
