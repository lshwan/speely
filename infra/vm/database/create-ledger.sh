#!/bin/bash
# Runs once, when the image's entrypoint initialises an empty data directory.
# The app's role owns its database and the ledger schema, its only schema, and nothing else.
set -euo pipefail

# The password is read from the environment inside psql, never passed on a command line.
psql -v ON_ERROR_STOP=1 --username postgres --dbname postgres \
  -v role="$SPEELY_DATABASE_ROLE" -v database="$SPEELY_DATABASE_NAME" \
  -v schema="$SPEELY_DATABASE_SCHEMA" <<'SQL'
\getenv password SPEELY_DATABASE_PASSWORD
CREATE ROLE :"role" LOGIN PASSWORD :'password';
CREATE DATABASE :"database" OWNER :"role" TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C';
\connect :"database"
DROP SCHEMA public;
CREATE SCHEMA :"schema" AUTHORIZATION :"role";
SQL
