#!/bin/bash
IFS=$'\t\n'
set -xeuo pipefail
env_file=${1:-.env}

# Names of the variables that have a value and end with _SECRET.
# Names with _KEY do not count, because CAPTCHA site keys are public.
secret_names() {
  sed -nE 's/^[[:space:]]*(export[[:space:]]+)?([A-Za-z0-9_]+_SECRET)[[:space:]]*[=:][[:space:]]*[^[:space:]#].*/\2/p' "$env_file" | sort -u
}

npx netlify link
npx netlify env:import "$env_file"
for name in $(secret_names); do
  npx netlify env:set "$name" --secret --force
done
