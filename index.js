/**
 * ============================================================
 * APIFY API CATCHER (Multi-key, CSV input, selectable outputs)
 * ============================================================
 *
 * ✅ What this program does:
 * - Reads API keys from: keys.json
 *     Format: ["apifyKey1","apifyKey2","apifyKey3"]
 *
 * - Reads website URLs from a CSV file
 *     You can pass --urlCol "Website" OR it auto-detects common names
 *
 * - Splits URLs into chunks (default 100 URLs per key)
 *     1 key runs 1 chunk
 *
 * - Runs Apify Actor: 9Sk4JJhEma9vBKqrg
 *
 * - At program start, asks output mode:
 *    1) ALL FIELDS (flattened wide CSV)
 *    2) SOCIAL PROFILES ONLY
 *    3) LEAD ENRICHMENT ONLY
 *    4) LEAD + SOCIAL (COMBO)
 *    5) ALL OUTPUTS (All fields + Social + Leads)
 *
 * ✅ Critical behavior (as requested):
 * - If user does NOT want leads:
 *      -> maximumLeadsEnrichmentRecords = 0   (saves credits)
 *      -> Departments prompt is NOT shown
 *
 * - If user wants social:
 *      -> scrapeSocialMediaProfiles = true for all
 *
 * ✅ Leads Departments filter (optional)
 * - Only prompted if lead enrichment is enabled (max leads > 0)
 * - Actor JSON field name:
 *      leadsEnrichmentDepartments: ["c_suite","product","engineering_technical", ...]

 * ✅ YOUR RULE (IMPORTANT):
 * - Departments prompt shows 15 options:
 *      1-14 = department list
 *      15   = "No department filter"
 * - If user selects 15:
 *      -> DO NOT include leadsEnrichmentDepartments in JSON at all
 * - If user selects 1-14:
 *      -> send leadsEnrichmentDepartments as an ARRAY (non-empty)
 *
 * ✅ Outputs created (in outputDir):
 * - apify_all_fields_<timestamp>.csv          (if output includes ALL FIELDS)
 * - apify_social_profiles_<timestamp>.csv     (if output includes SOCIAL)
 * - apify_lead_enrichment_<timestamp>.csv     (if output includes LEADS)
 * - used_keys.json                            (tracks keys used + urls processed)
 * - banned_keys.json                          (keys that failed + reason)
 *
 * ✅ Inputs (CLI):
 * - --keys      path to keys.json
 * - --input     path to CSV file with website URLs
 * - --urlCol    optional: name of the URL column (auto-detect if not provided)
 * - --batch     optional: URLs per key (default 100)
 * - --outputDir optional: output directory (default ./out)
 *
 * ✅ Example run (PowerShell):
 * node b.js `
 *   --keys "D:\...\keys.json" `
 *   --input "D:\...\a.csv" `
 *   --urlCol Website `
 *   --batch 100 `
 *   --outputDir "D:\...\out"
 *
 * ============================================================
 * UI NOTES (for future Electron UI)
 * ============================================================
 *
 * UI Inputs (you’ll expose in Electron):
 * - keysPath: string
 * - inputCsvPath: string
 * - urlCol: string | null
 * - batchSize: number                 // URLs per key (chunk size)
 * - outputDir: string
 * - outputChoice: "1"|"2"|"3"|"4"|"5"
 * - leadDepartmentsChoice:            // only shown if outputChoice includes leads
 *      - type: "none" | "selected"
 *      - selectedDepartments?: string[]   // only if type==="selected"
 * - proxyConfig (later): object
 *
 * UI Outputs:
 * - allFieldsCsvPath: string | null
 * - socialCsvPath: string | null
 * - leadsCsvPath: string | null
 * - usedKeysJsonPath: string
 * - bannedKeysJsonPath: string
 * - logs: JSON lines (stream these into UI console)
 *
 * ============================================================
 */

const fs = require("fs");
const path = require("path");
const csv = require("csv-parser");
const readline = require("readline");
const { createObjectCsvWriter } = require("csv-writer");
const { ApifyClient } = require("apify-client");

// Optional noise filter for remote actor logs (keeps terminal clean)
const QUIET_REMOTE_LOGS = process.env.QUIET_REMOTE_LOGS !== "false";
const NOISY_LOG_PATTERNS = [
  /contact-info-scraper runId/i,
  /CheerioCrawler:/i,
  /Proxy responded with 403/i,
  /Access to requested hostname is forbidden/i,
  /INFO  Processing /i,
  /INFO  Found /i,
  /Crawl finished/i,
  /Crawled \d+\/\d+ pages/i,
  /Experiencing problems/i,
];

function installNoiseFilter() {
  if (!QUIET_REMOTE_LOGS) return;
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, encoding, cb) => {
    const text = chunk ? chunk.toString() : "";
    if (NOISY_LOG_PATTERNS.some((re) => re.test(text))) {
      if (typeof cb === "function") cb();
      return true; // swallow noisy remote log
    }
    return originalWrite(chunk, encoding, cb);
  };
}

// ============================================================
// CONSTANTS / CONFIG
// ============================================================

// Apify actor we call
const ACTOR_ID = "9Sk4JJhEma9vBKqrg";

/**
 * Departments supported by the actor API (must match exactly)
 * Actor JSON field name: leadsEnrichmentDepartments
 */
const LEADS_DEPARTMENTS = [
  { label: "C-Suite", value: "c_suite" },
  { label: "Product", value: "product" },
  { label: "Engineering & Technical", value: "engineering_technical" },
  { label: "Design", value: "design" },
  { label: "Education", value: "education" },
  { label: "Finance", value: "finance" },
  { label: "Human Resources", value: "human_resources" },
  { label: "Information Technology", value: "information_technology" },
  { label: "Legal", value: "legal" },
  { label: "Marketing", value: "marketing" },
  { label: "Medical & Health", value: "medical_health" },
  { label: "Operations", value: "operations" },
  { label: "Sales", value: "sales" },
  { label: "Consulting", value: "consulting" },
];

/**
 * Base actor input
 *
 * IMPORTANT:
 * - Do NOT include leadsEnrichmentDepartments in BASE.
 *   If present, Apify validates it and it MUST be an array (not null).
 */
const BASE_ACTOR_INPUT = {
  maxRequestsPerStartUrl: 20,
  mergeContacts: true,
  maxDepth: 2,
  maxRequests: 9999999,
  sameDomain: true,
  considerChildFrames: true,

  // LEAD ENRICHMENT (credits)
  maximumLeadsEnrichmentRecords: 0, // set by selection

  // SOCIAL PROFILES
  scrapeSocialMediaProfiles: {
    facebooks: false,
    instagrams: false,
    youtubes: false,
    tiktoks: false,
    twitters: false,
  },

  useBrowser: false,
  waitUntil: "domcontentloaded",
  proxyConfig: { useApifyProxy: true },
};

// ============================================================
// CLI ARG HELPERS
// ============================================================

function getArg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const val = process.argv[idx + 1];
  if (!val || val.startsWith("--")) return fallback;
  return val;
}

function getIntArg(name, fallback) {
  const v = getArg(name, null);
  if (v === null) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

// ============================================================
// LOGGING (clean JSON logs for UI)
// ============================================================

function nowISO() {
  return new Date().toISOString();
}

function log(level, event, meta = {}) {
  console.log(JSON.stringify({ t: nowISO(), level, event, ...meta }));
}

function clearTerminal() {
  process.stdout.write("\x1Bc");
}

// ============================================================
// FILE HELPERS
// ============================================================

function safeMkdir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, obj) {
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2), "utf8");
}

// ============================================================
// CSV URL READER
// ============================================================

async function readUrlsFromCsv(csvPath, urlColHint) {
  return new Promise((resolve, reject) => {
    const urls = [];
    let detectedHeaders = null;

    fs.createReadStream(csvPath)
      .pipe(csv())
      .on("headers", (headers) => (detectedHeaders = headers))
      .on("data", (row) => {
        let col = urlColHint;

        if (!col) {
          const candidates = [
            "website",
            "Website",
            "url",
            "Url",
            "URL",
            "domain",
            "Domain",
            "site",
            "Site",
          ];
          col = candidates.find((c) => row[c] !== undefined) || null;
          if (!col && detectedHeaders?.length) col = detectedHeaders[0];
        }

        const raw = (row[col] || "").toString().trim();
        if (!raw) return;

        let u = raw;
        if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
        urls.push(u);
      })
      .on("end", () => resolve(urls))
      .on("error", reject);
  });
}

// ============================================================
// CHUNKING
// ============================================================

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// ============================================================
// APIFY DATASET FETCH
// ============================================================

async function fetchAllDatasetItems(client, datasetId) {
  const all = [];
  let offset = 0;
  const limit = 250;

  while (true) {
    const res = await client.dataset(datasetId).listItems({ offset, limit });
    const items = (res && res.items) || [];
    all.push(...items);
    if (items.length < limit) break;
    offset += limit;
  }
  return all;
}

// ============================================================
// ERROR CLASSIFIER
// ============================================================

function classifyApifyError(err) {
  const msg = (err && err.message ? err.message : "").toString();
  const status = err?.statusCode || err?.response?.status || null;

  if (status === 401 || /unauthorized|invalid token/i.test(msg)) return "INVALID_TOKEN (401)";
  if (status === 402 || /payment|required|billing|credits/i.test(msg))
    return "BILLING_REQUIRED / OUT_OF_CREDITS (402)";
  if (status === 429 || /rate limit|too many requests/i.test(msg)) return "RATE_LIMITED (429)";
  if (status === 403 || /forbidden/i.test(msg))
    return "FORBIDDEN (403) - permissions/plan restriction";
  if (/timed out|timeout/i.test(msg)) return "TIMEOUT / NETWORK";

  return `UNKNOWN_ERROR${status ? ` (${status})` : ""}`;
}

// ============================================================
// FLATTEN JSON -> WIDE CSV
// ============================================================

function flattenAny(value, prefix = "", out = {}) {
  if (value === null || value === undefined) {
    if (prefix) out[prefix] = value;
    return out;
  }

  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      const p = prefix ? `${prefix}/${i}` : `${i}`;
      flattenAny(v, p, out);
    });
    if (value.length === 0 && prefix) out[prefix] = "";
    return out;
  }

  if (typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 0 && prefix) out[prefix] = "";
    for (const k of keys) {
      const p = prefix ? `${prefix}/${k}` : k;
      flattenAny(value[k], p, out);
    }
    return out;
  }

  out[prefix] = value;
  return out;
}

// ============================================================
// OUTPUT ROW BUILDERS
// ============================================================

function buildSocialRow(item) {
  const joinOrEmpty = (arr) => (Array.isArray(arr) ? arr.join(" | ") : "");
  return {
    domain: item.domain || "",
    originalStartUrl: item.originalStartUrl || "",
    facebookProfiles: joinOrEmpty(item.facebooks),
    instagramProfiles: joinOrEmpty(item.instagrams),
    youtubeProfiles: joinOrEmpty(item.youtubes),
    tiktokProfiles: joinOrEmpty(item.tiktoks),
    twitterProfiles: joinOrEmpty(item.twitters),
  };
}

function buildLeadRow(item) {
  const lead = Array.isArray(item.leadsEnrichment) ? item.leadsEnrichment[0] : null;

  return {
    domain: item.domain || "",
    title: "",
    firstName: lead?.firstName || "",
    lastName: lead?.lastName || "",
    fullName: lead?.fullName || "",
    linkedinProfile: lead?.linkedinProfile || "",
    email: lead?.email || "",
    mobileNumber: lead?.mobileNumber || "",
    headline: lead?.headline || "",
    jobTitle: lead?.jobTitle || "",
    departments: Array.isArray(lead?.departments) ? lead.departments.join(" | ") : "",
    seniority: lead?.seniority || "",
    industry: lead?.industry || "",
    photoUrl: lead?.photoUrl || "",
    city: lead?.city || "",
    state: lead?.state || "",
    country: lead?.country || "",
    companyName: lead?.companyName || "",
    companyWebsite: lead?.companyWebsite || "",
    companySize: lead?.companySize || "",
    companyLinkedin: lead?.companyLinkedin || "",
    companyCity: lead?.companyCity || "",
    companyState: lead?.companyState || "",
    companyCountry: lead?.companyCountry || "",
    companyPhoneNumber: lead?.companyPhoneNumber || "",
    twitter: lead?.twitter || "",
    companyId: lead?.companyId || "",
    "departments/0": Array.isArray(lead?.departments) ? (lead.departments[0] || "") : "",
    personId: lead?.personId || "",
  };
}

// ============================================================
// INTERACTIVE PROMPTS
// ============================================================

async function askOutputChoice() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const question = (q) => new Promise((resolve) => rl.question(q, (ans) => resolve(ans)));

  console.log("Select output type:");
  console.log("  1) All fields (flattened wide CSV)");
  console.log("  2) Social media profiles ONLY");
  console.log("  3) Lead enrichment ONLY");
  console.log("  4) Lead + Social (COMBO)");
  console.log("  5) All outputs (All fields + Social + Leads)");
  console.log("");

  let choice = await question("Enter 1/2/3/4/5: ");
  choice = (choice || "").trim();
  rl.close();

  if (!["1", "2", "3", "4", "5"].includes(choice)) return "5";
  return choice;
}

/**
 * Departments prompt with "15 = no filter"
 *
 * Rules:
 * - If user enters "15" (ONLY) => return null (meaning: no filter, DO NOT send field)
 * - Else parse numbers 1-14 => return array of departments
 * - If invalid input => return null (no filter)
 */
async function askLeadsDepartmentsWithNoneOption() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const question = (q) => new Promise((resolve) => rl.question(q, (ans) => resolve(ans)));

  console.log("\nLeads departments selection");
  console.log("Pick department numbers (comma-separated).");
  console.log("15) No department filter (do not send the field)\n");

  LEADS_DEPARTMENTS.forEach((d, i) => console.log(`  ${i + 1}) ${d.label}`));
  console.log(`  15) No department filter`);
  console.log("\nExamples:");
  console.log("  1,14    -> C-Suite + Consulting");
  console.log("  15      -> No filter (field not sent)");
  console.log("");

  const ansRaw = (await question("Enter department numbers: ")).trim();
  rl.close();

  if (!ansRaw) {
    // If user just presses Enter, we treat it like "No filter"
    // (so we won't send leadsEnrichmentDepartments)
    return null;
  }

  // normalize tokens
  const tokens = ansRaw
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

  // If user chose 15 (and only 15), apply "no filter"
  if (tokens.length === 1 && tokens[0] === "15") return null;

  // If 15 appears with other numbers, ignore 15 and use the department list only
  const idxs = tokens
    .map((t) => parseInt(t, 10))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= LEADS_DEPARTMENTS.length)
    .map((n) => n - 1);

  if (!idxs.length) return null;

  const selected = Array.from(new Set(idxs.map((i) => LEADS_DEPARTMENTS[i].value)));
  return selected.length ? selected : null;
}

// ============================================================
// SELECTION → ACTOR INPUT SETTINGS
// ============================================================

function buildActorInputForSelection(choice) {
  const actorInput = JSON.parse(JSON.stringify(BASE_ACTOR_INPUT));

  const wantAllFields = choice === "1" || choice === "5";
  const wantSocialOnly = choice === "2";
  const wantLeadsOnly = choice === "3";
  const wantLeadsPlusSocial = choice === "4";
  const wantAllOutputs = choice === "5";

  // Leads ON?
  if (wantAllFields || wantLeadsOnly || wantLeadsPlusSocial || wantAllOutputs) {
    actorInput.maximumLeadsEnrichmentRecords = 1;
  } else {
    actorInput.maximumLeadsEnrichmentRecords = 0;
  }

  // Social ON?
  if (wantAllFields || wantSocialOnly || wantLeadsPlusSocial || wantAllOutputs) {
    actorInput.scrapeSocialMediaProfiles = {
      facebooks: true,
      instagrams: true,
      youtubes: true,
      tiktoks: true,
      twitters: true,
    };
  } else {
    actorInput.scrapeSocialMediaProfiles = {
      facebooks: false,
      instagrams: false,
      youtubes: false,
      tiktoks: false,
      twitters: false,
    };
  }

  // DO NOT add leadsEnrichmentDepartments here.
  return actorInput;
}

function choiceToModes(choice) {
  if (choice === "1") return { all: true, social: false, leads: false };
  if (choice === "2") return { all: false, social: true, leads: false };
  if (choice === "3") return { all: false, social: false, leads: true };
  if (choice === "4") return { all: false, social: true, leads: true };
  return { all: true, social: true, leads: true };
}

// ============================================================
// MAIN PROGRAM
// ============================================================

async function main() {
  installNoiseFilter();
  clearTerminal();

  // -------- UI/CLI Inputs ----------
  const keysPath = getArg("keys", "keys.json");
  const inputCsvPath = getArg(
    "input",
    "D:\\apollo aify leads fixer\\apollo aify leads fixer\\Contact Details Scraper\\a.csv"
  );
  const urlCol = getArg("urlCol", null);
  const batchSize = getIntArg("batch", 100);
  const outputDir = getArg("outputDir", path.join(process.cwd(), "out"));

  safeMkdir(outputDir);

  // Output tracking files
  const usedKeysPath = path.join(outputDir, "used_keys.json");
  const bannedKeysPath = path.join(outputDir, "banned_keys.json");

  // Load keys
  const keys = readJson(keysPath, null);
  if (!Array.isArray(keys) || keys.length === 0) {
    console.error(`keys.json is missing or empty: ${keysPath}`);
    process.exit(1);
  }

  // 1) Ask output mode
  const choice = await askOutputChoice();
  const modes = choiceToModes(choice);

  // Build base actor input based on choice
  const actorInputBase = buildActorInputForSelection(choice);

  // 2) If leads enabled -> ask departments (with 15 = none)
  if (actorInputBase.maximumLeadsEnrichmentRecords > 0) {
    const selectedDepartments = await askLeadsDepartmentsWithNoneOption();

    // If user chose some departments (array) -> set it
    // If user chose 15 / enter / invalid -> keep it absent
    if (Array.isArray(selectedDepartments) && selectedDepartments.length > 0) {
      actorInputBase.leadsEnrichmentDepartments = selectedDepartments;
    }
  }

  // Startup log for UI
  log("info", "startup", {
    actorId: ACTOR_ID,
    inputCsvPath,
    keysPath,
    batchSize,
    urlCol: urlCol || "(auto-detect)",
    outputDir,
    keysCount: keys.length,
    selection: choice,
    generateOutputs: modes,
    actorSettings: {
      maximumLeadsEnrichmentRecords: actorInputBase.maximumLeadsEnrichmentRecords,
      leadsEnrichmentDepartments: Array.isArray(actorInputBase.leadsEnrichmentDepartments)
        ? actorInputBase.leadsEnrichmentDepartments
        : "NOT_SENT (no filter)",
      scrapeSocialMediaProfiles: actorInputBase.scrapeSocialMediaProfiles,
    },
  });

  // Read URLs
  const urls = await readUrlsFromCsv(inputCsvPath, urlCol);
  const uniqueUrls = Array.from(new Set(urls));

  log("info", "urls_loaded", {
    totalRows: urls.length,
    uniqueUrls: uniqueUrls.length,
  });

  // Chunk URLs
  const urlChunks = chunk(uniqueUrls, batchSize);

  log("info", "chunks_created", {
    chunks: urlChunks.length,
    chunkSize: batchSize,
  });

  // Resume-safe files
  const usedKeys = readJson(usedKeysPath, []);
  const bannedKeys = readJson(bannedKeysPath, []);

  const usedMap = new Map(usedKeys.map((x) => [x.key, x]));
  const bannedMap = new Map(bannedKeys.map((x) => [x.key, x]));

  // Collect results
  const allItems = [];
  const socialRows = [];
  const leadRows = [];

  let chunkIndex = 0;
  let keyIndex = 0;

  while (chunkIndex < urlChunks.length && keyIndex < keys.length) {
    const key = keys[keyIndex];

    if (!key || typeof key !== "string") {
      log("warn", "bad_key_skipped", { keyIndex, keyType: typeof key });
      keyIndex++;
      continue;
    }

    if (bannedMap.has(key)) {
      log("warn", "key_banned_skipped", {
        keyIndex,
        keyMasked: `${key.slice(0, 4)}***${key.slice(-3)}`,
        reason: bannedMap.get(key).reason,
      });
      keyIndex++;
      continue;
    }

    const urlsForThisKey = urlChunks[chunkIndex];
    const client = new ApifyClient({ token: key });

    // Build actor input
    const actorInput = {
      ...actorInputBase,
      startUrls: urlsForThisKey.map((u) => ({ url: u })),
    };

    /**
     * SAFETY:
     * Apify validates "leadsEnrichmentDepartments" when present:
     * - must be an array
     * - should not be empty
     *
     * So if it's missing/invalid/empty -> delete it.
     */
    if (
      !Array.isArray(actorInput.leadsEnrichmentDepartments) ||
      actorInput.leadsEnrichmentDepartments.length === 0
    ) {
      delete actorInput.leadsEnrichmentDepartments;
    }

    log("info", "run_start", {
      chunkIndex,
      chunksTotal: urlChunks.length,
      keyIndex,
      keyMasked: `${key.slice(0, 4)}***${key.slice(-3)}`,
      urls: urlsForThisKey.length,
      maximumLeadsEnrichmentRecords: actorInput.maximumLeadsEnrichmentRecords,
      leadsEnrichmentDepartments: Array.isArray(actorInput.leadsEnrichmentDepartments)
        ? actorInput.leadsEnrichmentDepartments
        : "NOT_SENT (no filter)",
      scrapeSocialMediaProfiles: actorInput.scrapeSocialMediaProfiles,
    });

    try {
      const run = await client.actor(ACTOR_ID).call(actorInput);

      log("info", "actor_run_finished", {
        chunkIndex,
        runId: run?.id || "",
        defaultDatasetId: run?.defaultDatasetId || "",
      });

      const items = await fetchAllDatasetItems(client, run.defaultDatasetId);

      log("info", "dataset_items_fetched", { chunkIndex, items: items.length });

      allItems.push(...items);

      if (modes.social) for (const it of items) socialRows.push(buildSocialRow(it));
      if (modes.leads) for (const it of items) leadRows.push(buildLeadRow(it));

      const used = usedMap.get(key) || { key, runs: 0, urlsProcessed: 0, lastUsedAt: "" };
      used.runs += 1;
      used.urlsProcessed += urlsForThisKey.length;
      used.lastUsedAt = nowISO();
      usedMap.set(key, used);

      chunkIndex++;
      keyIndex++;
    } catch (err) {
      const reason = classifyApifyError(err);

      log("error", "actor_run_failed", {
        chunkIndex,
        keyIndex,
        keyMasked: `${key.slice(0, 4)}***${key.slice(-3)}`,
        reason,
        message: (err?.message || "").toString().slice(0, 500),
      });

      bannedMap.set(key, {
        key,
        reason,
        bannedAt: nowISO(),
        message: (err?.message || "").toString().slice(0, 1000),
      });

      keyIndex++;
    }

    writeJson(usedKeysPath, Array.from(usedMap.values()));
    writeJson(bannedKeysPath, Array.from(bannedMap.values()));
  }

  if (chunkIndex < urlChunks.length) {
    log("warn", "incomplete_processing", {
      processedChunks: chunkIndex,
      totalChunks: urlChunks.length,
      keysAvailable: keys.length,
      keysUsedOrTried: keyIndex,
      note: "Not enough working keys to finish all URL chunks.",
    });
  } else {
    log("info", "all_chunks_processed", { totalChunks: urlChunks.length });
  }

  // Output files
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const allPath = path.join(outputDir, `apify_all_fields_${stamp}.csv`);
  const socialPath = path.join(outputDir, `apify_social_profiles_${stamp}.csv`);
  const leadsPath = path.join(outputDir, `apify_lead_enrichment_${stamp}.csv`);

  // ALL FIELDS
  if (modes.all) {
    log("info", "build_all_fields_start", { items: allItems.length });

    const flattenedRows = [];
    const headerSet = new Set();

    for (const it of allItems) {
      const flat = flattenAny(it);
      flattenedRows.push(flat);
      for (const k of Object.keys(flat)) headerSet.add(k);
    }

    const headers = Array.from(headerSet).sort().map((h) => ({ id: h, title: h }));
    const writer = createObjectCsvWriter({ path: allPath, header: headers });

    const normalized = flattenedRows.map((r) => {
      const obj = {};
      for (const h of headerSet) obj[h] = r[h] ?? "";
      return obj;
    });

    await writer.writeRecords(normalized);

    log("info", "build_all_fields_done", {
      out: allPath,
      rows: normalized.length,
      cols: headers.length,
    });
  }

  // SOCIAL
  if (modes.social) {
    const headers = [
      { id: "domain", title: "domain" },
      { id: "originalStartUrl", title: "originalStartUrl" },
      { id: "facebookProfiles", title: "facebookProfiles" },
      { id: "instagramProfiles", title: "instagramProfiles" },
      { id: "youtubeProfiles", title: "youtubeProfiles" },
      { id: "tiktokProfiles", title: "tiktokProfiles" },
      { id: "twitterProfiles", title: "twitterProfiles" },
    ];

    const writer = createObjectCsvWriter({ path: socialPath, header: headers });
    await writer.writeRecords(socialRows);

    log("info", "build_social_done", { out: socialPath, rows: socialRows.length });
  }

  // LEADS
  if (modes.leads) {
    const headers = [
      { id: "domain", title: "domain" },
      { id: "title", title: "title" },
      { id: "firstName", title: "firstName" },
      { id: "lastName", title: "lastName" },
      { id: "fullName", title: "fullName" },
      { id: "linkedinProfile", title: "linkedinProfile" },
      { id: "email", title: "email" },
      { id: "mobileNumber", title: "mobileNumber" },
      { id: "headline", title: "headline" },
      { id: "jobTitle", title: "jobTitle" },
      { id: "departments", title: "departments" },
      { id: "seniority", title: "seniority" },
      { id: "industry", title: "industry" },
      { id: "photoUrl", title: "photoUrl" },
      { id: "city", title: "city" },
      { id: "state", title: "state" },
      { id: "country", title: "country" },
      { id: "companyName", title: "companyName" },
      { id: "companyWebsite", title: "companyWebsite" },
      { id: "companySize", title: "companySize" },
      { id: "companyLinkedin", title: "companyLinkedin" },
      { id: "companyCity", title: "companyCity" },
      { id: "companyState", title: "companyState" },
      { id: "companyCountry", title: "companyCountry" },
      { id: "companyPhoneNumber", title: "companyPhoneNumber" },
      { id: "twitter", title: "twitter" },
      { id: "companyId", title: "companyId" },
      { id: "departments/0", title: "departments/0" },
      { id: "personId", title: "personId" },
    ];

    const writer = createObjectCsvWriter({ path: leadsPath, header: headers });
    await writer.writeRecords(leadRows);

    log("info", "build_leads_done", { out: leadsPath, rows: leadRows.length });
  }

  const bannedList = Array.from(bannedMap.values());
  const usedList = Array.from(usedMap.values());

  log("info", "summary", {
    urlsTotalUnique: uniqueUrls.length,
    chunksTotal: urlChunks.length,
    chunksProcessed: chunkIndex,
    usedKeys: usedList.length,
    bannedKeys: bannedList.length,
    bannedReasons: bannedList.reduce((acc, x) => {
      acc[x.reason] = (acc[x.reason] || 0) + 1;
      return acc;
    }, {}),
    outputs: {
      allFields: modes.all ? allPath : null,
      socialProfiles: modes.social ? socialPath : null,
      leadEnrichment: modes.leads ? leadsPath : null,
    },
    metaFiles: {
      usedKeysJsonPath: usedKeysPath,
      bannedKeysJsonPath: bannedKeysPath,
    },
  });

  if (bannedList.length) {
    console.log("\n=== BANNED KEYS (with reasons) ===");
    for (const b of bannedList) console.log(`- ${b.key} => ${b.reason}`);
    console.log("=================================\n");
  }

  console.log("DONE.");
}

main().catch((e) => {
  log("fatal", "unhandled_error", { message: (e?.message || "").toString().slice(0, 1000) });
  process.exit(1);
});
