#!/usr/bin/env bash
# Times a long job by the app's ongoing notification: waits for one to appear, then for all of
# the app's ongoing notifications to go. Start the job yourself (or with --pull for a library
# pull-to-refresh) right before or after starting this.
# Usage: watch.sh <app> <test name: update|download|restore|...> [--pull] [timeout_s=1800]
source "$(dirname "$0")/lib.sh"
APP=$1; TEST=$2; PULL=""; [ "${3:-}" = "--pull" ] && { PULL=1; shift; }; TIMEOUT=${3:-1800}
PKG=$(pkg_of "$APP"); VER=$(version_of "$PKG")
ongoing() { sh_ dumpsys notification | grep -cE "NotificationRecord\(.*pkg=$PKG .*flags=[A-Z_|]*ONGOING_EVENT"; }
[ -n "$PULL" ] && pull_down
t0=$(date +%s.%N); seen=""
while :; do
  n=$(ongoing); now=$(date +%s.%N)
  if [ "${n:-0}" -gt 0 ]; then seen=1
  elif [ -n "$seen" ]; then break
  elif awk "BEGIN{exit !($now-$t0 > 30)}"; then echo "no ongoing notification from $PKG within 30 s" >&2; exit 1
  fi
  awk "BEGIN{exit !($now-$t0 > $TIMEOUT)}" && { echo "timed out" >&2; exit 1; }
  sleep 1
done
s=$(awk "BEGIN{printf \"%.1f\", $(date +%s.%N)-$t0}")
record "$APP" "$VER" "$TEST" seconds "$s"
echo "$APP $VER $TEST: $s s"
