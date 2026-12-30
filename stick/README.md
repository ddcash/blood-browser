# Blood Browser for the OpenStick

A small program in Blood that the web console starts instead of `chromium-headless-shell`. It passes the console's commands to a light engine and adds passkeys. The console itself is not changed.

| Engine | Blank page | GitHub's start page | Video |
|---|---|---|---|
| [blood-browser](https://github.com/context-dot-dev/blood-browser) by context-dot-dev, written in Blood | 22 MB | 55 to 65 MB | no |
| Chromium's smallest build, as this program starts it | 49 MB | 76 to 81 MB | yes |
| The same Chromium as the console starts it by itself | 72 MB | 101 MB | yes |

Measured on a 64-bit PC, not on a stick. Heavy pages such as YouTube need 250 to 450 MB with either engine.

## Install

The browser must have been installed in the web console once, which makes its account and fonts. Then, in the folder with these files, as root:

    sh install.sh            # the light engine
    sh install.sh chromium   # Chromium, with more pages working and video
    sh install.sh remove     # back to how it was

## Passkeys

- A site asks, the console shows the question, and you confirm with your passkey PIN. The PIN is chosen with the first passkey.
- They are in `/var/lib/openstick-browser/passkeys.json`, encrypted with the PIN. "Delete sign-ins, visited pages and downloads" in the console deletes them too, so keep a second way to sign in.
- The question is an ordinary page prompt, so a website could imitate it. Only type the PIN when you just asked to sign in, and use it for nothing else.
- They work on the page itself, not inside a frame from another site, and are not offered in a form's suggestions.

## Limits

- Nobody has audited the light engine's security. Use Chromium for accounts that matter.
- Google may refuse browsers of this kind.
- No extensions yet.

## Build

`blood build stick.main -o blood-browser` with Blood 0.0.28. For the stick add `BLOOD_CPU=generic` and `--target linux-arm64`. The engine has to be built from source with `BLOOD_CPU=generic` as well, because its ARM download needs a newer processor.

Test: `BLOOD_BROWSER_FOLDER=/folder/with/engine node tests/passkeys.mjs ./blood-browser`
