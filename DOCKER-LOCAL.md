# Local Docker testing

This Docker setup runs an isolated local copy of MEEKA'S. On its first start,
it copies `backend/gezi.db` into the `meekas_test_data` Docker volume as
`gezi-test.db`. Your normal `backend/gezi.db` is never used for runtime writes.

## Start

1. Copy `.env.example` to `.env` and replace the local secret.
2. Run `docker compose up --build`.
3. Open [http://localhost:8000](http://localhost:8000).

The Café menu is at [http://localhost:8000/website.html](http://localhost:8000/website.html).
The landing card, café ordering, POS and KDS share this isolated database.

## Day-to-day commands

- Start in the background: `docker compose up --build -d`
- See logs: `docker compose logs -f`
- Stop safely: `docker compose down`
- Rebuild after dependency changes: `docker compose up --build`

## Reset only the Docker test data

This deliberately removes *only* the Docker test volume. It never deletes
`backend/gezi.db`.

```sh
docker compose down --volumes
docker compose up --build
```

Copy `backend/gezi.db` to a dated backup before replacing or importing your
real catalogue. The Docker test database remains the place for test orders.
