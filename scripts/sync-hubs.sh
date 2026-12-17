#!/usr/bin/env bash
# Copy the latest Teacher Hub and Student Hub prototypes into the site.
# Usage: scripts/sync-hubs.sh <teacher-hub index.html> <student-hub index.html> [setup-wizard index.html]
set -euo pipefail
cd "$(dirname "$0")/.."
cp "$1" public/teacher/index.html
cp "$2" public/student/index.html
if [ -n "${3:-}" ]; then cp "$3" public/setup/index.html; fi
echo "Hubs updated. Commit and push to deploy."
