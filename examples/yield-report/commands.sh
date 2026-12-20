#!/bin/sh
# The commands that write examples/yield-report, run from an empty directory. What they write is
# kept unedited, apart from the files benchmark.ts counts as handwritten: `node
# tests/apps/regenerate.mjs --check yield-report` runs them again and compares.
set -eu

npm create @indx-workspace yield-report -- --template portal --yes
