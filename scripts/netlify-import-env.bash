#!/bin/bash
IFS=$'\t\n'
set -xeuo pipefail
env_file=${1:-.env}

has_value() {
  grep -qE "^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*[=:][[:space:]]*[^[:space:]#]" "$env_file"
}

npx netlify link
npx netlify env:import "$env_file"
npx netlify env:set JWT_SECRET --secret --force
npx netlify env:set LOOPS_SO_SECRET --secret --force
# Usually only the secret of the chosen CAPTCHA provider is set, or none.
# For a missing variable env:set would try to create one without a value.
for name in RECAPTCHA_SECRET HCAPTCHA_SECRET; do
  if has_value "$name"; then
    npx netlify env:set "$name" --secret --force
  fi
done
