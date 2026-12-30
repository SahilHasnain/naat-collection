#!/usr/bin/env node

/**
 * Export Naats to Static JSON
 *
 * Interactively selects one or more registered brands and exports their naats
 * and channels from Appwrite (TablesDB, with Databases fallback) to static JSON.
 *
 * Usage:
 *   npm run export:static                                  # interactive brand picker
 *   node scripts/export-naats-to-json.js --interactive     # interactive brand picker
 *   APP_PROJECT_ID=asad-raza-attari node scripts/export-naats-to-json.js
 *   node scripts/export-naats-to-json.js --projects asad-raza-attari,naat-collection
 *
 * Output:
 *   static-exports/<project-id>/naats-export.json
 *   static-exports/<project-id>/channels-export.json
 */

const fs = require("fs-extra");
const nodeFs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");
const dotenv = require("dotenv");
const { Client, Databases, TablesDB, Query } = require("node-appwrite");
const { getProject, projectIds } = require("../apps/mobile/brands");

const args = process.argv.slice(2);

function getArg(name) {
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function usage() {
  console.log(`Usage:
  npm run export:static                                  # interactive brand picker
  node scripts/export-naats-to-json.js --interactive     # interactive brand picker
  APP_PROJECT_ID=<brand> node scripts/export-naats-to-json.js
  node scripts/export-naats-to-json.js --projects <brand,...>

Options:
  --projects       Comma-separated brand IDs or numbers
  --interactive    Force interactive brand selection
  --help           Show this help`);
}

if (args.includes("--help") || args.includes("-h")) {
  usage();
  process.exit(0);
}

const ENV_KEYS = [
  "APPWRITE_ENDPOINT",
  "APPWRITE_PROJECT_ID",
  "APPWRITE_DATABASE_ID",
  "APPWRITE_NAATS_COLLECTION_ID",
  "APPWRITE_CHANNELS_COLLECTION_ID",
];

function envFileFor(projectId) {
  for (const file of [
    path.join(__dirname, `../.env.${projectId}`),
    path.join(__dirname, `../apps/mobile/.env.${projectId}`),
  ]) {
    if (nodeFs.existsSync(file)) return file;
  }
  return null;
}

function envFor(projectId, singleTarget) {
  const file = envFileFor(projectId);
  const values = file ? dotenv.parse(nodeFs.readFileSync(file)) : {};
  const suffix = projectId.replace(/[^A-Za-z0-9]/g, "_").toUpperCase();

  for (const key of ENV_KEYS) {
    if (singleTarget && process.env[key] !== undefined) values[key] = process.env[key];
    const specific = `${key}_${suffix}`;
    if (process.env[specific] !== undefined) values[specific] = process.env[specific];
  }
  return values;
}

function apiKeyFor(projectId, env, singleTarget) {
  const specific = `APPWRITE_API_KEY_${projectId.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}`;
  if (process.env[specific]) return process.env[specific];
  if (env.APPWRITE_API_KEY) return env.APPWRITE_API_KEY;
  if (singleTarget && process.env.APPWRITE_API_KEY) return process.env.APPWRITE_API_KEY;
  return null;
}

function configFor(projectId, singleTarget) {
  const brand = getProject(projectId);
  const env = envFor(projectId, singleTarget);
  const suffix = projectId.replace(/[^A-Za-z0-9]/g, "_").toUpperCase();
  const apiKey = apiKeyFor(projectId, env, singleTarget);
  if (!apiKey) {
    throw new Error(
      `No APPWRITE_API_KEY found for "${projectId}"; set APPWRITE_API_KEY_${suffix} or add it to .env.${projectId}.`,
    );
  }
  return {
    projectId,
    brand,
    apiKey,
    endpoint: env[`APPWRITE_ENDPOINT_${suffix}`] || env.APPWRITE_ENDPOINT || brand.appwrite.endpoint,
    appwriteProjectId: env[`APPWRITE_PROJECT_ID_${suffix}`] || env.APPWRITE_PROJECT_ID || brand.appwrite.projectId,
    databaseId: env[`APPWRITE_DATABASE_ID_${suffix}`] || env.APPWRITE_DATABASE_ID || brand.appwrite.databaseId,
    naatsCollectionId:
      env[`APPWRITE_NAATS_COLLECTION_ID_${suffix}`] ||
      env.APPWRITE_NAATS_COLLECTION_ID ||
      brand.appwrite.naatsCollectionId,
    channelsCollectionId:
      env[`APPWRITE_CHANNELS_COLLECTION_ID_${suffix}`] ||
      env.APPWRITE_CHANNELS_COLLECTION_ID ||
      brand.appwrite.channelsCollectionId,
  };
}

function parseProjectList(raw) {
  const list = [...new Set(String(raw || "").split(",").map((value) => {
    const token = value.trim();
    const numericChoice = /^\d+$/.test(token) ? projectIds[Number(token) - 1] : undefined;
    return numericChoice || token;
  }).filter(Boolean))];
  if (!list.length) throw new Error("Select at least one brand.");
  for (const id of list) {
    if (!projectIds.includes(id)) {
      throw new Error(`Unknown brand "${id}". Available: ${projectIds.join(", ")}`);
    }
  }
  return list;
}

async function collectInput() {
  const projectArg = getArg("projects") || process.env.APP_PROJECT_ID;
  const interactive = args.includes("--interactive") || !projectArg;
  if (!interactive) return { projectArg, interactive: false };
  if (!stdin.isTTY) {
    throw new Error("Interactive mode needs a terminal. Pass --projects <brand,...> instead.");
  }

  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    console.log("Registered brands:");
    projectIds.forEach((id, index) => console.log(`  ${index + 1}. ${id}`));
    const answer = (await rl.question("Select brand(s) to export (comma-separated; IDs or numbers) [1]: ")).trim();
    return { projectArg: answer || "1", interactive: true };
  } finally {
    rl.close();
  }
}

function isFallbackError(error) {
  const code = error?.code;
  const message = String(error?.message || error);
  return (
    code === 401 ||
    code === 403 ||
    code === 404 ||
    /missing scopes|not valid for this request|not found|unknown table|unknown collection/i.test(message)
  );
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetch all rows/documents in batches with rate-limit retry.
 */
async function fetchAllPages(request, resultKey, options = {}) {
  const all = [];
  let offset = 0;
  const limit = options.limit || 500;
  let batchCount = 0;

  while (true) {
    batchCount++;
    console.log(`  Batch ${batchCount}: offset ${offset}...`);

    const queries = [Query.limit(limit), Query.offset(offset)];
    if (options.excludeFilter) {
      queries.push(Query.or([Query.equal("exclude", false), Query.isNull("exclude")]));
    }
    if (options.orderDescUploadDate) queries.push(Query.orderDesc("uploadDate"));
    if (options.orderAscChannelName) queries.push(Query.orderAsc("channelName"));

    try {
      const response = await request(queries);
      const items = response[resultKey] || [];
      all.push(...items);
      console.log(`    ✓ Fetched ${items.length} item(s) (total: ${all.length})`);
      if (items.length < limit) break;
      offset += limit;
      await delay(200);
    } catch (error) {
      console.error(`    ✗ Error fetching batch ${batchCount}:`, error.message);
      if (error.code === 429) {
        console.log("    ⏳ Rate limited, waiting 5 seconds...");
        await delay(5000);
        continue;
      }
      throw error;
    }
  }

  console.log(`✅ Fetched ${all.length} item(s) in ${batchCount} batch(es)`);
  return all;
}

/**
 * Create a reader that prefers TablesDB and falls back to legacy Databases
 * when a project/key only exposes collections.
 */
async function createReader(config) {
  const client = new Client()
    .setEndpoint(config.endpoint)
    .setProject(config.appwriteProjectId)
    .setKey(config.apiKey);
  const tablesDB = new TablesDB(client);
  const databases = new Databases(client);
  let mode = "TablesDB";
  const columnsByTable = new Map();

  async function columnsFor(tableId) {
    if (!columnsByTable.has(tableId)) {
      const table = await tablesDB.getTable({
        databaseId: config.databaseId,
        tableId,
      });
      columnsByTable.set(tableId, new Set((table.columns || []).map((column) => column.key)));
    }
    return columnsByTable.get(tableId);
  }

  function useLegacy(reason) {
    mode = "Databases";
    console.log(`  ℹ TablesDB unavailable (${reason}); falling back to Databases API.`);
  }

  return {
    get mode() {
      return mode;
    },
    async listNaats() {
      console.log("📥 Fetching all naats from Appwrite...");
      if (mode === "TablesDB") {
        try {
          const columns = await columnsFor(config.naatsCollectionId);
          return await fetchAllPages(
            (queries) =>
              tablesDB.listRows({
                databaseId: config.databaseId,
                tableId: config.naatsCollectionId,
                queries,
              }),
            "rows",
            {
              excludeFilter: columns.has("exclude"),
              orderDescUploadDate: columns.has("uploadDate"),
            },
          );
        } catch (error) {
          if (!isFallbackError(error)) throw error;
          useLegacy(error.message);
        }
      }
      return fetchAllPages(
        (queries) =>
          databases.listDocuments(config.databaseId, config.naatsCollectionId, queries),
        "documents",
        { excludeFilter: true, orderDescUploadDate: true },
      );
    },
    async listChannels() {
      console.log("📥 Fetching all channels from Appwrite...");
      if (mode === "TablesDB") {
        try {
          const columns = await columnsFor(config.channelsCollectionId);
          const queries = [Query.limit(100)];
          if (columns.has("channelName")) queries.push(Query.orderAsc("channelName"));
          const response = await tablesDB.listRows({
            databaseId: config.databaseId,
            tableId: config.channelsCollectionId,
            queries,
          });
          console.log(`✅ Fetched ${(response.rows || []).length} channels`);
          return response.rows || [];
        } catch (error) {
          if (!isFallbackError(error)) throw error;
          useLegacy(error.message);
        }
      }
      const response = await databases.listDocuments(
        config.databaseId,
        config.channelsCollectionId,
        [Query.orderAsc("channelName"), Query.limit(100)],
      );
      console.log(`✅ Fetched ${(response.documents || []).length} channels`);
      return response.documents || [];
    },
  };
}

function generateMetadata(itemCount) {
  return {
    exportedAt: new Date().toISOString(),
    totalItems: itemCount,
    version: "1.0",
    source: "Appwrite Database",
    expiresAt: null, // Never expires, but should be refreshed monthly
    note: "This is a static fallback export. Data may be outdated.",
  };
}

async function exportData() {
  const input = await collectInput();
  const projectList = parseProjectList(input.projectArg);

  for (const projectId of projectList) {
    const config = configFor(projectId, projectList.length === 1);
    const outputDir = path.join(__dirname, "../static-exports", projectId);
    const naatsOutput = path.join(outputDir, "naats-export.json");
    const channelsOutput = path.join(outputDir, "channels-export.json");
    const rootNaatsOutput = path.join(__dirname, "../static-exports/naats-export.json");
    const rootChannelsOutput = path.join(__dirname, "../static-exports/channels-export.json");

    console.log(`\n🚀 Starting data export for ${projectId}...\n`);
    await fs.ensureDir(outputDir);
    console.log(`📁 Output directory: ${outputDir}\n`);

    const reader = await createReader(config);
    console.log(`🔌 API: ${reader.mode}\n`);

    const naats = await reader.listNaats();
    console.log("");
    const channels = await reader.listChannels();
    console.log("");

    const naatsExport = {
      metadata: generateMetadata(naats.length),
      data: naats,
    };
    const channelsExport = {
      metadata: generateMetadata(channels.length),
      data: channels,
    };

    console.log("💾 Writing naats to file...");
    await fs.writeJson(naatsOutput, naatsExport, { spaces: 2 });
    const naatsSize = (await fs.stat(naatsOutput)).size;
    console.log(`✅ Saved: ${naatsOutput}`);
    console.log(`   Size: ${(naatsSize / 1024 / 1024).toFixed(2)} MB`);

    console.log("💾 Writing channels to file...");
    await fs.writeJson(channelsOutput, channelsExport, { spaces: 2 });
    const channelsSize = (await fs.stat(channelsOutput)).size;
    console.log(`✅ Saved: ${channelsOutput}`);
    console.log(`   Size: ${(channelsSize / 1024).toFixed(2)} KB`);

    // Legacy YouTube/upload tools consume root exports for the main brand only.
    if (projectId === "naat-collection") {
      await fs.writeJson(rootNaatsOutput, naatsExport, { spaces: 2 });
      await fs.writeJson(rootChannelsOutput, channelsExport, { spaces: 2 });
      console.log("✅ Mirrored naat-collection exports to static-exports/ root for upload tools");
    }

    console.log("\n✅ Export completed successfully!\n");

    console.log("📊 Summary:");
    console.log(`   Brand: ${projectId}`);
    console.log(`   Naats: ${naats.length}`);
    console.log(`   Channels: ${channels.length}`);
    console.log(`   Total size: ${((naatsSize + channelsSize) / 1024 / 1024).toFixed(2)} MB`);
    console.log("");

    console.log("📤 Next steps:");
    console.log("   1. Commit files to Git:");
    console.log(`      git add static-exports/${projectId}/`);
    console.log('      git commit -m "Add static export for fallback"');
    console.log("      git push");
    console.log("");
    console.log("   2. Access via jsDelivr CDN:");
    console.log(`      ${config.brand.static.naatsUrl}`);
    console.log(`      ${config.brand.static.channelsUrl}`);
    console.log("");
    console.log("   3. Update app with fallback logic (see implementation files)");
  }
}

exportData().catch((error) => {
  console.error("\n❌ Export failed:", error.message || error);
  process.exit(1);
});
