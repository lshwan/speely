#!/bin/bash
# Usage: fetch-secrets.sh OUTPUT_FILE NAME=secret-id...
# Writes the latest Secret Manager versions to a 0600 env file in tmpfs. Never prints a value.
set -euo pipefail
source /etc/speely/host.env

output="$1"
shift

token="$(curl -sf -H 'Metadata-Flavor: Google' \
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token' \
  | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')"
[ -n "$token" ] || { echo "No access token from the metadata server" >&2; exit 1; }

umask 077
staged="$(mktemp "${output}.XXXXXX")"
trap 'rm -f "$staged"' EXIT

for pair in "$@"; do
  name="${pair%%=*}"
  secret="${pair#*=}"

  response="$(curl -sf -H "Authorization: Bearer $token" \
    "https://secretmanager.googleapis.com/v1/projects/${PROJECT_ID}/secrets/${secret}/versions/latest:access")" \
    || { echo "Secret $secret has no readable version; add one as infra/README.md describes" >&2; exit 1; }

  encoded="$(printf '%s' "$response" | tr -d ' \n' | sed -n 's/.*"data":"\([^"]*\)".*/\1/p')"
  value="$(printf '%s' "$encoded" | base64 -d)"

  case "$value" in
    ''|*[[:space:]]*) echo "Secret $secret is empty or contains whitespace" >&2; exit 1 ;;
  esac

  printf '%s=%s\n' "$name" "$value" >> "$staged"
done

mv "$staged" "$output"
trap - EXIT
