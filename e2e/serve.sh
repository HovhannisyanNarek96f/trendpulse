#!/usr/bin/env sh
# Builds and serves the app exactly as the Docker image does: the standalone server.js,
# not `next start` (which doesn't support output: "standalone").
set -eu
DIST="${NEXT_DIST_DIR:-.next-e2e}"
npx next build
rm -rf "$DIST/standalone/$DIST/static"
cp -R "$DIST/static" "$DIST/standalone/$DIST/static"
exec node "$DIST/standalone/server.js"
