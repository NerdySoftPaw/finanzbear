# Updates & backups

## Updates

```sh
docker compose pull && docker compose up -d
```

Database migrations run at start. Pin `FINANZBEAR_VERSION` in `.env` to update deliberately,
and read the [release notes](https://github.com/NerdySoftPaw/finanzbear/releases) first.

With Helm: `helm upgrade` with the new chart or `image.tag` version.

## Backups

All data lives in one SQLite file in the `/data` volume. Back up this volume regularly – or,
while the server runs, just the database:

```sh
sqlite3 finanzbear.db ".backup backup.db"
```

For continuous backups (e.g. to S3/R2) Litestream works well.

!!! warning "Keep `BANK_KEY_SECRET` too"
    Enable Banking and FinTS keys are stored encrypted in the database. Without the same
    `BANK_KEY_SECRET` they can't be read after a restore – keep it apart from the backups,
    e.g. in your password manager.
