# Blood Browser for the OpenStick

A small program in Blood that the web console starts instead of `chromium-headless-shell`. It passes the console's commands to a light engine and adds passkeys, saved passwords and extensions. The console itself is not changed.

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

## Passwords

- After a sign-in the console asks whether to save the password. The next time, name and password are filled in and you press the site's button yourself. With several accounts on a site you pick one by its number.
- They are sealed in the same file as the passkeys, with the same PIN. The PIN is asked for once, at the first site with a saved password after the browser started. Until the browser stops, whoever can use the console's browser can use the passwords too: lock them on the page below, or stop the browser.
- `https://passwords.blood/`, in the console's browser, lists them, and adds, shows, changes and deletes them, imports a CSV file from Chrome, Edge or Firefox, and changes the PIN.
- "Delete sign-ins, visited pages and downloads" in the console deletes them too.
- "Cancel" on the offer means not for this site until the browser starts again. A password is only filled in on the exact address it was saved for, not inside frames and not in forms for new accounts.
- The file shows, to someone who has it and guesses a website, whether a password for that website is saved. The password and the account's name stay sealed.

## Sign in with a copied command

In another browser where you are signed in, open the developer tools, choose "Copy as cURL (bash)" for a request to the site, and paste all of it into the address bar of the console's browser. The tab gets the command's cookies and opens the site. For Google Voice it is the same command as on the console's Google Voice page.

- The command opens the account to anyone who has it. It is caught on its way and does not reach the search engine, but only with Blood Browser: Chromium by itself would search for it.
- A command only has the cookies of the address it went to. Some sites, Google among them, may still ask for a sign-in, or end a session that moved to another device.
- The cookies stay for at most 180 days, or until the site or "Delete sign-ins" ends them.

## Extensions

Open `https://extensions.blood/` in the console's browser. This address exists only inside this browser. Paste the address of an extension's page in the Chrome or Firefox store (Edge's does not work yet), look at what it may do, and add it. "Open" shows what its button in a toolbar would show, in a new tab.

Tested: Dark Reader works, from Firefox's format. SponsorBlock and uBlock Origin Lite show their pages, but were not tried on real sites.

- Blocking requests does not work yet, so ad blockers do not block. Use the console's own ad blocker.
- There are no context menus, toolbar badges, notifications or cookies for extensions, and no updates by themselves: add one again to update it.
- An extension's background part takes 35 to 60 MB. After a minute without work it is stopped and comes back when it is needed, if the extension allows that. Those in Chrome's current format do, most from Firefox do not, so prefer Chrome's store where there is a choice.
- With Chromium as the engine, an extension can only read from other websites with plain requests.

## Load

- Drawing the picture takes at most half of one processor, and a quarter for what has been moving by itself for more than four seconds, such as an advertisement. A still page is looked at every two seconds.
- A tab that was shown and no longer is gets its timers and frames once a second.
- Each tab of the light engine is a process of its own. When memory runs out, that tab ends and the others stay.
- Memory that is freed goes back to the device at once. This costs up to a tenth more processor time while scrolling.
- Decoded pictures out of sight go once they take more than 16 MB. Kept downloads stay within what the console asks for.
- A tab nobody has looked at for ten seconds lets go of its pictures, letters and unused script memory, and makes them again when shown.
- A picture that keeps coming out the same while the page works is made less often, until something is typed or clicked.

`relay.c` sets how memory is given back, `engine.patch` makes the other changes to the engine; it is for commit f0302b6 of the engine.

## Limits

- Nobody has audited the light engine's security. Use Chromium for accounts that matter.
- Google may refuse browsers of this kind.
- Extensions have limits: see above.

## Build

`blood build stick.main -o blood-browser` with Blood 0.0.28. For the stick add `BLOOD_CPU=generic` and `--target linux-arm64`. The engine has to be built from source with `BLOOD_CPU=generic` as well, because its ARM download needs a newer processor: see `engine-build.sh`.

Tests: `blood test`, and with `engine`, `page.js`, `addon.js` and `manager.html` in a folder, `BLOOD_BROWSER_FOLDER=/that/folder node tests/passkeys.mjs ./blood-browser` and the same with `tests/passwords.mjs` and `tests/extensions.mjs`.
