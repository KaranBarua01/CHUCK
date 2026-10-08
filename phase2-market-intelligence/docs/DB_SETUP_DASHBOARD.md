# Initialize Phase 2 D1 using Cloudflare Dashboard

**Target database only:** `chph2-mi-db` (UUID `0dd4c6e7-98e7-4427-96b4-6e50ccc66618`).

The application does not run schema migrations automatically. A user with Cloudflare
account permissions must perform this remote database change. It has NOT been run
by committing this document or the migration SQL to GitHub.

1. In Cloudflare dashboard, open **Storage & databases > D1 > chph2-mi-db > Console**.
2. Open the GitHub source file
   `db/migrations/0001_phase2_foundation.sql` on branch `phase2/market-intelligence`.
3. Use **Copy raw file** in GitHub, paste the SQL into **the Console of chph2-mi-db only**,
   and select **Execute**. Do not run this on `injcoedb` or `coecleanerdb`.
4. After success, in the same console run this *read-only* verification query:

   ```sql
   SELECT name FROM sqlite_master
   WHERE type = 'table' AND name LIKE 'chmi_%'
   ORDER BY name;
   ```

5. Expected: exactly eight new `chmi_` tables, all empty. They can be inspected
   in the D1 **Tables** tab. If the query reports fewer than eight or an error,
   stop and share the exact error before touching anything else.

Do not enable scraping or model inference in this step. The three Phase 2 Workers
stay undeployed. Once they are deployed in a later reviewed step, the authenticated
`GET /v1/system/db-status` endpoint can confirm the eight required tables.

Cloudflare references:
- https://developers.cloudflare.com/d1/get-started/
- https://developers.cloudflare.com/d1/wrangler-commands/
