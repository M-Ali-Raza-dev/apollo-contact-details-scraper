# Contact Details Scraper

A CLI that reads website URLs from a CSV, runs the Apify actor `9Sk4JJhEma9vBKqrg` with your API keys, and exports clean CSV outputs. You can choose which outputs to generate (All fields, Social profiles, Lead enrichment) and optionally filter leads by department. Built for later UI integration.

## Overview
- Multi-key execution using `keys.json`.
- CSV input of websites, auto-detects the URL column.
- Chunked processing: N URLs per key (`--batch`).
- Clean terminal logs (remote actor noise filtered by default).
- Outputs saved to the `out` folder with timestamps.

## Inputs
- `keys.json`: Array of Apify API tokens, e.g. `["apify_api_XXXXX", "apify_api_YYYYY"]`.
- CSV file (e.g., `a.csv`): Contains a column with website URLs.
- URL column detection: If `--urlCol` is not provided, common names are auto-detected (`Website`, `website`, `url`, `URL`, etc.).

### Optional Settings (for future UI)
You can expose these in your UI and pass them as flags later. Even if not yet wired in code, design your UI around these controls:

- Crawl Limits
  - `maxRequestsPerStartUrl`: number (default `20`)
  - `mergeContacts`: boolean (default `true`)
  - `maxDepth`: number (default `2`)

- Social Profiles (toggles)
  - `social.facebooks`: boolean (default `false`)
  - `social.instagrams`: boolean (default `false`)
  - `social.youtubes`: boolean (default `false`)
  - `social.tiktoks`: boolean (default `false`)
  - `social.twitters`: boolean (default `false`)

- Proxy Settings
  - `proxy.useApifyProxy`: boolean (default `true`)
  - `proxy.groups`: string (comma-separated Apify proxy groups, optional)
  - `proxy.country`: string (ISO country code for routing, optional)

### Actor Input Settings (key ones)
- `maximumLeadsEnrichmentRecords`: `0` (disable) or `1` (enable lead enrichment). Controlled by output choice.
- `scrapeSocialMediaProfiles`: toggled on/off based on output choice.
- `leadsEnrichmentDepartments`: optional array of department slugs when lead enrichment is enabled. If you choose "No filter", this field is not sent.
- `maxRequestsPerStartUrl`: default `20`.
- `maxDepth`: default `2`.
- `maxRequests`: large upper bound.
- `sameDomain`: `true`.
- `considerChildFrames`: `true`.
- `useBrowser`: `false`.
- `waitUntil`: `domcontentloaded`.
- `proxyConfig`: `{ useApifyProxy: true }`.

### Department Filter (Lead Enrichment)
When lead enrichment is enabled, you can optionally filter by department. You will be prompted to select numbers:

1) C-Suite
2) Product
3) Engineering & Technical
4) Design
5) Education
6) Finance
7) Human Resources
8) Information Technology
9) Legal
10) Marketing
11) Medical & Health
12) Operations
13) Sales
14) Consulting
15) No department filter (do not send the field)

If you select departments, the actor receives the corresponding slugs:
`["c_suite", "product", "engineering_technical", "design", "education", "finance", "human_resources", "information_technology", "legal", "marketing", "medical_health", "operations", "sales", "consulting"]`

## Outputs
All outputs are written to the `out` directory you specify (default: `./out`). Each run creates files with a timestamp.

- `apify_all_fields_<timestamp>.csv`: Flattened, wide CSV containing full actor output.
- `apify_social_profiles_<timestamp>.csv`: Social profiles only.
- `apify_lead_enrichment_<timestamp>.csv`: Lead enrichment fields only (one lead per domain when enabled).
- `used_keys.json`: Summary of keys used, with run counts and URLs processed.
- `banned_keys.json`: Keys that failed, with a reason and message.

## CLI Usage
From the `Contact Details Scraper` folder:

```powershell
node c `
  --keys "D:\apollo aify leads fixer\apollo aify leads fixer\Contact Details Scraper\keys.json" `
  --input "D:\apollo aify leads fixer\apollo aify leads fixer\Contact Details Scraper\a.csv" `
  --urlCol Website `
  --batch 100 `
  --outputDir "D:\apollo aify leads fixer\apollo aify leads fixer\Contact Details Scraper\out"
```

Example with future toggles (illustrative — wire these when you build the UI):

```powershell

You will be prompted to select an output mode:
- 1) All fields (flattened wide CSV)
- 2) Social media profiles ONLY
- 3) Lead enrichment ONLY
- 4) Lead + Social (COMBO)
- 5) All outputs (All fields + Social + Leads)

If you choose a mode that enables lead enrichment (1,3,4,5), you’ll be prompted for departments. Enter numbers like `1,14` or `15` for no filter.

## Clean Terminal Logs
The script filters verbose remote actor logs by default. To see full logs, set:

```powershell
$env:QUIET_REMOTE_LOGS = "false"; node c
```

To restore clean logs:

```powershell
Remove-Item Env:QUIET_REMOTE_LOGS; node c
```

## Notes for Future UI
- Inputs you’ll likely expose:
  - `keysPath`, `inputCsvPath`, `urlCol`, `batchSize`, `outputDir`, `outputChoice`
  - `leadDepartmentsChoice`: `none` or `selected[]`
  - Crawl limits: `maxRequestsPerStartUrl`, `mergeContacts`, `maxDepth`
  - Social toggles: `social.facebooks`, `social.instagrams`, `social.youtubes`, `social.tiktoks`, `social.twitters`
  - Proxy config: `proxy.useApifyProxy`, `proxy.groups`, `proxy.country`
- Outputs to display in UI:
  - Paths to generated CSVs
  - `used_keys.json`, `banned_keys.json`
  - Stream of concise JSON logs already printed by the CLI

## Quick Tips
- If you don’t want lead enrichment, choose an output mode that disables it; the script sets `maximumLeadsEnrichmentRecords=0` to save credits.
- If your CSV has a custom URL column name, provide it via `--urlCol` to avoid wrong auto-detection.
- The script de-duplicates URLs before processing.
- Keys are rotated per chunk (`--batch` controls chunk size).
