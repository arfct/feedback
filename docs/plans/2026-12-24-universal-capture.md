# Universal capture

The Mac and Android capture apps take a picture of any app, optionally say which app it shows, and send it where the person chooses. Both follow the same rules. This builds on [the platform plan](2026-12-19-platform.md), which has the capture methods and permissions.

An agent on the same computer as a destination, and the Mac app working with the browser extension, are in [capture anywhere](2026-12-25-capture-anywhere.md).

## Decisions

1. **The app and the destination are separate choices.** The app says what the picture shows. The destination says where the report goes. Detecting an app may suggest a destination; it never locks one.
2. **The app is optional.** macOS fills in the app that was in front. Android can't read the foreground app without usage access, so it starts at None unless the share names a referrer. Either can be changed or set to None. With None, the envelope has `context.surface.kind: "system"` and no app name, bundle ID, package, window title, version or build.
3. **A relay destination is a product and, when the product has several, one of its configured adapters.** `GET /v2/products` and `/v2/products/resolve` list each product's adapter names in `destinations`, in order. The envelope names the choice in `routing.destination`.
4. **Without `routing.destination`, nothing changes:** the report goes to every destination the product lists. With it, the report goes only to that adapter. A name the product doesn't list is refused with `400 invalid_envelope` at `/routing/destination`, after the sender is authorized and before anything is stored.
5. **The relay's configuration is the limit.** A client can choose among a product's destinations. It can't add one or supply an address.
6. **Local destinations need no account.** macOS: Copy image and Save to file. Android: Share and Save to Photos. The image has its drawings burned in. Nothing goes to the relay.
7. **The last destination is remembered** per app, and overall for captures with no app.

## Not in this plan

- Reading Android's foreground app, which needs usage access.
- Distribution, signing and store listings (platform plan, Open 3 and 4).
