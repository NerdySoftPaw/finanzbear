# Updates & Backups

## Updates

```sh
docker compose pull && docker compose up -d
```

Datenbank-Migrationen laufen beim Start. Mit `FINANZBEAR_VERSION` in der `.env` pinnt ihr eine
Version und aktualisiert bewusst – vorher die
[Release Notes](https://github.com/NerdySoftPaw/finanzbear/releases) lesen.

Bei Helm: `helm upgrade` mit neuer Chart- bzw. `image.tag`-Version.

## Backups

Alle Daten liegen in einer SQLite-Datei im Volume `/data`. Sichert dieses Volume regelmäßig –
oder im laufenden Betrieb nur die Datenbank:

```sh
sqlite3 finanzbear.db ".backup backup.db"
```

Für fortlaufende Sicherungen (z. B. nach S3/R2) eignet sich Litestream.

!!! warning "`BANK_KEY_SECRET` mitsichern"
    Die Schlüssel für Enable Banking und FinTS liegen verschlüsselt in der Datenbank. Ohne
    denselben `BANK_KEY_SECRET` lassen sie sich nach einer Wiederherstellung nicht lesen –
    bewahrt ihn getrennt von den Backups auf, z. B. im Passwortmanager.
