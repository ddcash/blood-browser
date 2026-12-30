# Blood Browser

A web browser whose program is written in [Blood](https://github.com/anomalyco/blood). It has its own
start page and an extension manager that takes extensions made for Chrome, Edge and Firefox.

**Early version, Linux x86-64 only.**

## What is Blood and what is not

| Part | Written in |
|---|---|
| Starting up, settings folder, extension manager, converter for Firefox extensions, the start page's and manager's back end | Blood (`*.blood`) |
| The link between Blood and the engine's function tables | C (`native/shim.c`) |
| What you see on the start page and in the extension manager | HTML and JavaScript (`ui/`) |
| Drawing pages, running JavaScript, tabs, address bar, bookmarks, history, downloads, passwords, private windows, developer tools | Chromium, through [CEF](https://github.com/chromiumembedded/cef) (C++) |

Pages use as much memory as in Chrome, because the engine is the same.

## Build and run

You need Linux x86-64, Blood 0.0.28, Clang 16 or newer, Python 3 and about 1 GB of storage.

```sh
tools/build.sh        # out/blood-browser
tools/get-engine.sh   # the newest stable engine, in out/engine
out/blood-browser
```

The engine does not update itself. Run `tools/get-engine.sh` often, because each new version closes
security holes. `blood-browser --help` lists the settings.

## Extensions

Open **Extensions** on the start page, then paste a link from the Chrome, Edge or Firefox store, or choose
a `.crx`, `.xpi` or `.zip` file. The browser shows what the extension may do before you add it. It starts
to work after a restart, which the page offers.

Extensions in Chrome's current format (Manifest V3) are used as they are. Others are converted. That cannot
save every extension:

- **Blockers that stop requests while they happen**, such as the full uBlock Origin. Chromium removed what they need. uBlock Origin Lite works.
- **Extensions whose background part needs a page**, such as Violentmonkey 2.31.
- **Firefox-only features**, such as container tabs.

Added extensions do not update themselves. Add them again to get a newer version.

| Tested | From | Result |
|---|---|---|
| Dark Reader 4.9.138 | Firefox | Works |
| uBlock Origin Lite 2025.831 | Chrome | Works |
| SponsorBlock 6.1.2 | Firefox | Starts without errors; not tried on YouTube |
| uBlock Origin 1.78.2 | Firefox | Does not start |
| Violentmonkey 2.31.0 | Firefox and older Chrome format | Does not start |

## Tests

```sh
blood test
xvfb-run -a node tests/browser.mjs [link or file of an extension]...
```

## Other people's work in here

`cef/include` holds CEF's headers (see `cef/LICENSE.txt`), with the C ones made by CEF's own translator, and
one list from Chromium.
