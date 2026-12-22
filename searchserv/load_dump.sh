#!/bin/bash
# Loads the search data when the database is created. Mounted over the init script of the postgis image,
# because the dump creates the postgis extension itself.
set -eo pipefail

if [ -f /dump/db.sql ]; then
    # shortcut: dumps made with PostGIS 3.6 ask for the tiger geocoder, which 3.7 no longer has;
    # drop this filter once every server has run "zskarte.sh init" with 3.7
    sed -e '/^CREATE EXTENSION IF NOT EXISTS postgis_tiger_geocoder /d' \
        -e '/^COMMENT ON EXTENSION postgis_tiger_geocoder /d' \
        -e '/^COPY tiger\./,/^\\\.$/d' /dump/db.sql \
        | psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"
else
    echo "no db.sql found, the search stays empty until \"zskarte.sh init\" has run" >&2
fi
