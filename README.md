# CHUCK

Source for Chuck's two Cloudflare Workers, based on the local **3.9.99.5 FIX2** build.

| Folder | Worker | Role |
| --- | --- | --- |
| `chuck-automation/` | `chuck-automation` | Slack commands, conversation, routing, and user-facing workflows |
| `chuck-data-engine/` | `chuck-data-engine` | Cleaner transformation, queue processing, and COE data work |

Each Worker retains its own `package.json`, `wrangler.jsonc`, source, tests, migrations, scripts, and deployment notes. Read `FIX2-DEPLOY.md` and `DEPLOY-ORDER.txt` in the Worker folders before deployment. Deploy the data engine first, then automation.

Install dependencies separately in each Worker folder with `npm ci`. Local dependencies, Wrangler state, generated bundles, credentials, and operational data are intentionally excluded from Git. Configure Cloudflare secrets in Cloudflare rather than in this repository.

This repository is a source snapshot. It does not itself deploy either Worker or migrate a production database.

