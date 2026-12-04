# Staging environment

`dev` is production: the EC2 server deploys `origin/dev` into `/var/www/html`
every hour. Changes go through a staging site on the same server first.

## Branch flow

```
feature/* ──PR──▶ staging ──(check the staging site)──PR──▶ dev (production) ──release──▶ main
```

1. Branch from `staging` (`git switch -c feature/my-change origin/staging`) and open a PR into `staging`.
   CI (`validate`) must pass before it can merge.
2. Within the hour (minute 30), the staging site at `/var/www/staging` updates to `origin/staging` and
   reruns `scripts/pull_api_data.py` against its own SQLite DB and `data/`.
   Check the pages there. Run any one-off jobs the change needs on staging first
   (see [One-off jobs](#one-off-jobs-on-staging)).
3. Open a PR from `staging` into `dev`. CI and the full pipeline dry-run (`smoke-test.yml`) run on it.
   Merging ships it to production at the next full hour.
4. Releases go from `dev` into `main` as before; `auto-tag-main.yml` tags them.

Hotfixes may go straight to `dev` by PR. Then merge `dev` back into `staging` so the branches don't drift.

## How the deploy works

Production and staging run the same script, `scripts/auto_deploy_dev.sh`, with different settings:

| Setting | Flag | Production (default) | Staging |
|---|---|---|---|
| `REPO_DIR` | `--repo-dir` | `/var/www/html` | `/var/www/staging` |
| `BRANCH` | `--branch` | `dev` | `staging` |
| `LOG_FILE` | `--log-file` | `/var/log/wavepool-auto-deploy.log` | `/var/log/wavepool-staging-deploy.log` |
| `LOCK_FILE` | `--lock-file` | `/tmp/wavepool-auto-deploy.lock` | `/tmp/wavepool-staging-deploy.lock` |
| `WAVE_POOL_BASE_OUTPUT_DIR` | `--base-output-dir` | `/var/www/html` | `/var/www/staging` |

Every setting can be an env var or a flag, and the flag wins. With nothing set, the script does exactly
what it did before: it deploys production. `WAVE_POOL_BASE_OUTPUT_DIR` defaults to `REPO_DIR`, so the
DB and `data/` live in the checkout being deployed. The script refuses to run a non-production checkout
whose output dir is `/var/www/html`. To see what a set of flags resolves to without deploying, run:

```bash
scripts/auto_deploy_dev.sh --print-config --repo-dir /var/www/staging --branch staging
```

The two cron lines are in `cronjobs/ec2-auto-deploy.cron` (production, minute 0) and
`cronjobs/ec2-staging-deploy.cron` (staging, minute 30). The staging line runs the copy of the deploy
script in the staging checkout, so changes to the script itself are tried on staging first.

## One-time EC2 setup

Run these on the EC2 server as the user whose crontab holds the production deploy line
(`crontab -l` shows `/var/www/html/scripts/auto_deploy_dev.sh`).
They need the `staging` branch to exist on GitHub with this change on it.

### 1. Second checkout

```bash
sudo mkdir -p /var/www/staging
sudo chown "$(stat -c %U:%G /var/www/html)" /var/www/staging
git clone --branch staging "$(git -C /var/www/html remote get-url origin)" /var/www/staging
```

The clone uses the same remote URL, and so the same credentials or deploy key, as production.

Optional: copy production's history so staging pages show the same past data. Use SQLite's online
backup, so the copy is consistent even while production is writing:

```bash
mkdir -p /var/www/staging/data
sqlite3 /var/www/html/data/wave_pool_weather.db ".backup '/var/www/staging/data/wave_pool_weather.db'"
```

Without it, staging starts with an empty DB and builds its own history.

### 2. Log file

```bash
sudo touch /var/log/wavepool-staging-deploy.log
sudo chown "$(stat -c %U:%G /var/log/wavepool-auto-deploy.log)" /var/log/wavepool-staging-deploy.log
```

### 3. First deploy by hand

```bash
/var/www/staging/scripts/auto_deploy_dev.sh --print-config --repo-dir /var/www/staging --branch staging \
  --log-file /var/log/wavepool-staging-deploy.log --lock-file /tmp/wavepool-staging-deploy.lock \
  --base-output-dir /var/www/staging
```

Check the output, then run the same command without `--print-config`. A fresh clone is already up to
date, so the script only backfills `data/last_deploy.txt` and exits. To build the forecast data now:

```bash
cd /var/www/staging && WAVE_POOL_BASE_OUTPUT_DIR=/var/www/staging python3 scripts/pull_api_data.py
```

Confirm `ls /var/www/staging/data/forecasts/` lists fresh files and that
`/var/www/html/data/wave_pool_weather.db` was not modified (`ls -l`).

### 4. Serve it privately

Use a separate hostname, e.g. `staging.wavepoolweather.com` (add a DNS A record pointing at the
server's IP). Protect it with basic auth and `noindex` so search engines and visitors stay on
production. Find out which web server runs:

```bash
systemctl is-active nginx apache2 httpd
```

Create the password file (`htpasswd` is in `apache2-utils` / `httpd-tools`):

```bash
sudo htpasswd -c /etc/wavepool-staging.htpasswd <username>
```

**nginx**: `/etc/nginx/sites-available/wavepool-staging` (or `/etc/nginx/conf.d/wavepool-staging.conf`):

```nginx
server {
    listen 80;
    server_name staging.wavepoolweather.com;
    root /var/www/staging;
    index index.html;

    auth_basic "Wave Pool Weather staging";
    auth_basic_user_file /etc/wavepool-staging.htpasswd;
    add_header X-Robots-Tag "noindex, nofollow" always;

    # Never serve the git repo or the SQLite DB.
    location ~ /\.git { deny all; }
    location ~ \.db$ { deny all; }
}
```

Enable it (`sudo ln -s /etc/nginx/sites-available/wavepool-staging /etc/nginx/sites-enabled/` on
Debian/Ubuntu), then `sudo nginx -t && sudo systemctl reload nginx`.

**Apache**: `/etc/apache2/sites-available/wavepool-staging.conf` (or `/etc/httpd/conf.d/wavepool-staging.conf`):

```apache
<VirtualHost *:80>
    ServerName staging.wavepoolweather.com
    DocumentRoot /var/www/staging

    <Directory /var/www/staging>
        AuthType Basic
        AuthName "Wave Pool Weather staging"
        AuthUserFile /etc/wavepool-staging.htpasswd
        Require valid-user
    </Directory>
    Header always set X-Robots-Tag "noindex, nofollow"

    # Never serve the git repo or the SQLite DB.
    RedirectMatch 404 /\.git
    <FilesMatch "\.db$">
        Require all denied
    </FilesMatch>
</VirtualHost>
```

On Debian/Ubuntu: `sudo a2enmod headers && sudo a2ensite wavepool-staging`. Then
`sudo apachectl configtest && sudo systemctl reload apache2` (or `httpd`).

If production uses HTTPS through certbot, add the staging name too:
`sudo certbot --nginx -d staging.wavepoolweather.com` (or `--apache`).

No DNS change possible? Serve on a port instead (`listen 8080;` / `<VirtualHost *:8080>` plus
`Listen 8080`), and open that port in the EC2 security group to your own IP only.

### 5. Install the cron line

```bash
crontab -e
```

Add the line from `cronjobs/ec2-staging-deploy.cron` below the production line, and keep the production
line as is. Check with `crontab -l`, and after the next half hour with
`tail /var/log/wavepool-staging-deploy.log`.

## One-off jobs on staging

Run them from the staging checkout with its own output dir, never from `/var/www/html`:

```bash
cd /var/www/staging && WAVE_POOL_BASE_OUTPUT_DIR=/var/www/staging python3 scripts/<job>.py
```

Check the result on the staging site before promoting to `dev`. After the merge, run the same job once in
production if production needs its output before that job's own cron next runs.
