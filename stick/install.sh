#!/bin/sh
# Puts Blood Browser on an OpenStick, in front of the browser that the web console already installed.
# Run it as root in the folder with these files:  sh install.sh [blood|chromium|remove]
#   blood     the light engine written in Blood (default)
#   chromium  Chromium's smallest build, started so that it needs less memory
#   remove    back to how it was; the passkeys stay
set -eu
umask 022
cd "$(dirname "$0")"
to=/opt/blood-browser name=/usr/local/bin/chromium-headless-shell
test "$(id -u)" = 0 || { echo "Run this as root." >&2; exit 1; }
if test "${1:-blood}" = remove; then
  test "$(readlink "$name" 2>/dev/null)" != "$to/blood-browser" || rm -f "$name"
  rm -rf "$to"
  echo "Removed. The web console uses Chromium again."
  exit
fi
test ! -e "$name" || test "$(readlink "$name")" = "$to/blood-browser" || { echo "$name is something else, so nothing was changed." >&2; exit 1; }
case ${1:-blood} in
  blood) engine=$to/blood-engine ;;
  chromium)
    engine=
    for p in /usr/bin/chromium-headless-shell /usr/bin/chrome-headless-shell; do test ! -x "$p" || engine=$p; done
    test -n "$engine" || { echo "Install the browser in the web console first." >&2; exit 1; } ;;
  *) echo "Use: sh install.sh [blood|chromium|remove]" >&2; exit 1 ;;
esac
mkdir -p "$to" /usr/local/bin
for f in blood-browser blood-engine page.js addon.js manager.html; do
  cp "$f" "$to/$f.new"
  chmod 755 "$to/$f.new"
  mv -f "$to/$f.new" "$to/$f"
done
chmod 644 "$to/page.js" "$to/addon.js" "$to/manager.html"
ln -sfn "$engine" "$to/engine"
"$to/engine" --version || { echo "The engine does not run on this device, so the web console was left as it is." >&2; exit 1; }
ln -sfn "$to/blood-browser" "$name"
echo "Done. Stop and start the browser in the web console."
