# Deploying vera-bot (Docker + HTTPS on 443)

This setup is for the EC2 server `ubuntu@3.111.178.216`, a t2.small running Ubuntu 24.04.

| Already on that server | How this deploy avoids it |
|---|---|
| urja-api (Docker, nginx on **port 80**) | Port 80 is left alone. Caddy gets its certificate on 443 only. |
| RustDesk (ports 21115–21119), noirquest (Node 18, port 8123) | No host packages are installed and the system Node isn't touched. Everything runs in containers. |

Two containers, defined in `docker-compose.yml` as the Compose project `vera-bot`:

| Container | Image | Memory cap | Ports |
|---|---|---|---|
| `bot` | built from `Dockerfile` (node:24-alpine + `src/`) | 256 MB | none on the host (private network) |
| `caddy` | caddy:2-alpine | 128 MB | **443** |

Together they use about 80 MB; the server has about 1.3 GB free.

Public URL: **https://3-111-178-216.sslip.io**. [sslip.io](https://sslip.io) is a free DNS name that resolves to the IP inside it, so Let's Encrypt can issue a real certificate without buying a domain.

---

## 1. AWS console (one time)

1. **Security group → Edit inbound rules:** add **TCP 443** and **UDP 443** (optional, for HTTP/3) from `0.0.0.0/0`.
2. **Elastic IP:** allocate one and associate it with the instance. Without it, the public IP changes after a stop/start and your submitted URL breaks.
   - If you do this, the IP changes once. Use the new IP everywhere below.

## 2. Deploy (from Git Bash on your PC)

```bash
cd ~/Desktop/vera-ai-challenge/vera-bot
bash deploy/deploy.sh ubuntu@3.111.178.216 ~/Downloads/urja-key.pem
```

The script:
1. Uploads only `Dockerfile`, the compose file, the Caddyfile, `package.json`, `tsconfig.json` and `src/` to `~/vera-bot` on the server.
2. Creates `~/vera-bot/.env` (`SITE_ADDRESS=3-111-178-216.sslip.io`) and `~/vera-bot/bot.env` the first time.
3. Stops with an error if something else already owns port 443.
4. Runs `docker compose up -d --build` and waits for the bot's health check.
5. Calls `https://3-111-178-216.sslip.io/v1/healthz` from your PC. On the first deploy, allow up to a minute for the certificate.

Re-running it redeploys the latest code. Your `.env` and `bot.env` are kept.

### Or by hand on the server

```bash
# on your PC
ssh -i ~/Downloads/urja-key.pem ubuntu@3.111.178.216 'mkdir -p ~/vera-bot'
scp -i ~/Downloads/urja-key.pem -r Dockerfile .dockerignore docker-compose.yml bot.env.example package.json tsconfig.json src deploy ubuntu@3.111.178.216:~/vera-bot/
# on the server
ssh -i ~/Downloads/urja-key.pem ubuntu@3.111.178.216
cd ~/vera-bot
echo "SITE_ADDRESS=3-111-178-216.sslip.io" > .env
cp bot.env.example bot.env
docker compose up -d --build
```

## 3. Team details for `/v1/metadata`

```bash
ssh -i ~/Downloads/urja-key.pem ubuntu@3.111.178.216
nano ~/vera-bot/bot.env        # TEAM_NAME, TEAM_MEMBERS, CONTACT_EMAIL, SUBMITTED_AT
cd ~/vera-bot && docker compose up -d   # recreates the bot with the new values
```

## 4. Verify from your PC

```bash
curl https://3-111-178-216.sslip.io/v1/healthz
curl https://3-111-178-216.sslip.io/v1/metadata
node scripts/http-smoke.ts https://3-111-178-216.sslip.io     # full judge-style check
curl -X POST https://3-111-178-216.sslip.io/v1/teardown       # reset memory before an official run
```

Then submit **`https://3-111-178-216.sslip.io`** as the bot URL.

---

## Day-to-day (on the server, in `~/vera-bot`)

| Task | Command |
|---|---|
| Status | `docker compose ps` |
| Bot logs (live) | `docker compose logs -f bot` |
| Certificate / proxy logs | `docker compose logs -f caddy` |
| Restart the bot | `docker compose restart bot` |
| Log every request | add `VERA_DEBUG=1` to `bot.env`, then `docker compose up -d` |
| Stop everything | `docker compose down` (your other apps are not affected) |
| Resource use | `docker stats --no-stream` |

## Troubleshooting

- **The public URL times out:** 443 isn't open in the security group (step 1).
- **Certificate error, or Caddy logs `challenge failed`:**
  - 443 must be reachable from the internet; Let's Encrypt connects to it.
  - Wait a minute and retry: `docker compose restart caddy`.
- **`port 443 is already used by another program`:** something else took 443. Free it, or put the bot behind that program instead.
- **New IP (Elastic IP or a restart):**
  1. Edit `~/vera-bot/.env` to `SITE_ADDRESS=<new-ip-with-dashes>.sslip.io`.
  2. Run `docker compose up -d`.
  3. Submit the new URL.
- **Memory:** the caps (256 MB bot, 128 MB Caddy) keep a fault from starving urja-api, RustDesk or noirquest.
