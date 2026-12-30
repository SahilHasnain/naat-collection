#!/usr/bin/env node

/**
 * Idempotently provision the Appwrite database and storage resources used by
 * the mobile apps and their Appwrite Functions using the TablesDB API.
 *
 * Preview (no writes):
 *   npm run provision:appwrite -- --project naat-collection
 * Apply:
 *   npm run provision:appwrite -- --project naat-collection --apply
 *
 * The Appwrite project itself and its API key must already exist. The API key
 * needs databases, tables, columns, indexes, buckets and files scopes.
 */

const path = require("node:path");
const dotenv = require("dotenv");
const sdk = require("node-appwrite");
const { getProject, projectIds } = require("../apps/mobile/brands");

const args = process.argv.slice(2);
const getArg = (name) => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const projectId = getArg("project") || process.env.APP_PROJECT_ID;
const apply = args.includes("--apply");

let brand;
try {
  brand = getProject(projectId);
} catch (error) {
  console.error(error.message);
  console.log(`Available projects: ${projectIds.join(", ")}`);
  process.exit(1);
}

if (!projectId) {
  console.error("Missing --project. Available projects:", projectIds.join(", "));
  process.exit(1);
}

const envPath = path.resolve(__dirname, "..", `.env.${projectId}`);
if (require("node:fs").existsSync(envPath)) {
  dotenv.config({ path: envPath, override: false });
}

const config = {
  endpoint: process.env.APPWRITE_ENDPOINT || brand.appwrite.endpoint,
  projectId: process.env.APPWRITE_PROJECT_ID || brand.appwrite.projectId,
  apiKey: process.env.APPWRITE_API_KEY || process.env.APPWRITE_SECRET_KEY,
  databaseId: process.env.APPWRITE_DATABASE_ID || brand.appwrite.databaseId,
  collections: {
    naats: process.env.APPWRITE_NAATS_COLLECTION_ID || brand.appwrite.naatsCollectionId || "naats",
    channels: process.env.APPWRITE_CHANNELS_COLLECTION_ID || brand.appwrite.channelsCollectionId || "channels",
    audioCache: process.env.APPWRITE_AUDIO_CACHE_COLLECTION_ID || brand.appwrite.audioCacheCollectionId || "audio-cache",
    aiJobs: process.env.APPWRITE_AI_JOBS_COLLECTION_ID || brand.appwrite.aiJobsCollectionId || "ai_jobs",
    liveRadio: process.env.APPWRITE_LIVE_RADIO_COLLECTION_ID || brand.appwrite.liveRadioCollectionId || "live_radio",
    liveRadioListeners: process.env.APPWRITE_LIVE_RADIO_LISTENERS_COLLECTION_ID || brand.appwrite.liveRadioListenersCollectionId || "live_radio_listeners",
    voiceVariantsTable: process.env.APPWRITE_VOICE_VARIANTS_TABLE_ID || brand.appwrite.voiceVariantsTableId || "voice_variants",
  },
  buckets: {
    audio: process.env.APPWRITE_AUDIO_BUCKET_ID || brand.appwrite.audioBucketId || "audio-files",
    cutAudio: process.env.APPWRITE_CUT_AUDIO_BUCKET_ID || brand.appwrite.cutAudioBucketId || "cut-audio-files",
  },
};

const missing = [];
if (!config.endpoint) missing.push("APPWRITE_ENDPOINT");
if (!config.projectId) missing.push("APPWRITE_PROJECT_ID");
if (!config.apiKey) missing.push("APPWRITE_API_KEY");
if (!config.databaseId) missing.push("APPWRITE_DATABASE_ID");
if (missing.length) {
  console.error("Missing required configuration:", missing.join(", "));
  process.exit(1);
}

const client = new sdk.Client()
  .setEndpoint(config.endpoint)
  .setProject(config.projectId)
  .setKey(config.apiKey);

const databases = new sdk.Databases(client);
const tablesDB = new sdk.TablesDB(client);
const storage = new sdk.Storage(client);

const publicRead = [sdk.Permission.read(sdk.Role.any())];
const noPermissions = [];

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function column(type, key, options = {}) {
  return { type, key, ...options };
}

const tableSpecs = [
  {
    id: config.collections.naats,
    name: "Naats",
    permissions: publicRead,
    columns: [
      column("string", "title", { size: 500, required: true }),
      column("string", "youtubeId", { size: 32, required: true }),
      column("string", "channelId", { size: 64, required: true }),
      column("string", "channelName", { size: 255, required: true }),
      column("string", "thumbnail", { size: 500 }),
      column("string", "thumbnailUrl", { size: 500 }),
      column("integer", "duration", { min: 0 }),
      column("integer", "durationSeconds", { min: 0 }),
      column("datetime", "uploadDate"),
      column("integer", "views", { required: true, min: 0 }),
      column("string", "audioId", { size: 100 }),
      column("string", "cutAudio", { size: 100 }),
      column("boolean", "best", { default: false }),
      column("boolean", "exclude", { default: false }),
      column("boolean", "isRadio", { default: false }),
      column("boolean", "excludeFromAI", { default: false }),
      column("string", "cutSegments", { size: 50000 }),
      column("float", "cutDuration", { min: 0 }),
      column("string", "cutStatus", { size: 32 }),
      column("string", "cutModelVersion", { size: 128 }),
      column("string", "pendingSourceAudioId", { size: 100 }),
      column("string", "pendingCutSegments", { size: 50000 }),
      column("string", "pendingCutAudio", { size: 100 }),
      column("float", "pendingCutDuration", { min: 0 }),
      column("string", "pendingCutStatus", { size: 32 }),
      column("string", "pendingCutModelVersion", { size: 128 }),
    ],
    indexes: [
      { key: "title_search", type: "Fulltext", columns: ["title"] },
      { key: "channelId_idx", type: "Key", columns: ["channelId"] },
      { key: "youtubeId_idx", type: "Key", columns: ["youtubeId"] },
      { key: "views_idx", type: "Key", columns: ["views"] },
      { key: "best_idx", type: "Key", columns: ["best"] },
    ],
  },
  {
    id: config.collections.channels,
    name: "Channels",
    permissions: publicRead,
    columns: [
      column("string", "channelId", { size: 64, required: true }),
      column("string", "channelName", { size: 255, required: true }),
      column("integer", "naatCount", { min: 0, default: 0 }),
      column("datetime", "lastUpdated"),
      column("integer", "minLatest", { min: 0 }),
      column("integer", "minPopular", { min: 0 }),
      column("integer", "maxDuration", { min: 0 }),
      column("boolean", "isOther", { default: false }),
      column("string", "type", { size: 20 }),
      column("string", "playlistId", { size: 100 }),
    ],
    indexes: [
      { key: "channelId_unique", type: "Unique", columns: ["channelId"] },
    ],
  },
  {
    id: config.collections.audioCache,
    name: "Audio Cache",
    permissions: [sdk.Permission.create("users")],
    rowSecurity: true,
    columns: [
      column("string", "youtubeId", { size: 32, required: true }),
      column("string", "audioId", { size: 100 }),
      column("string", "naatId", { size: 64 }),
      column("integer", "status", { min: 0, default: 0 }),
    ],
    indexes: [
      { key: "youtubeId_idx", type: "Unique", columns: ["youtubeId"] },
    ],
  },
  {
    id: config.collections.aiJobs,
    name: "AI Jobs",
    permissions: publicRead,
    columns: [
      column("string", "type", { size: 32, required: true }),
      column("string", "naatId", { size: 64 }),
      column("string", "status", { size: 32, required: true }),
      column("integer", "priority", { min: 0, default: 0 }),
      column("datetime", "leaseUntil"),
      column("string", "error", { size: 5000 }),
      column("string", "resultJson", { size: 50000 }),
      column("datetime", "startedAt"),
      column("datetime", "finishedAt"),
      column("string", "voicePreset", { size: 32 }),
      column("float", "pitchSemitones"),
      column("string", "outputAudioId", { size: 64 }),
    ],
    indexes: [
      { key: "type_status_created", type: "Key", columns: ["type", "status", "$createdAt"], orders: ["ASC", "ASC", "ASC"] },
      { key: "naatId_idx", type: "Key", columns: ["naatId"], orders: ["ASC"] },
      { key: "status_lease_idx", type: "Key", columns: ["status", "leaseUntil"], orders: ["ASC", "ASC"] },
    ],
  },
  {
    id: config.collections.liveRadio,
    name: "Live Radio",
    permissions: publicRead,
    columns: [
      column("boolean", "isLive", { default: false }),
      column("string", "currentNaatId", { size: 100 }),
      column("datetime", "startedAt"),
      column("integer", "listenerCount", { min: 0, default: 0 }),
    ],
    indexes: [],
  },
  {
    id: config.collections.liveRadioListeners,
    name: "Live Radio Listeners",
    permissions: noPermissions,
    columns: [
      column("string", "sessionId", { size: 100, required: true }),
      column("datetime", "connectedAt", { required: true }),
      column("datetime", "lastPing"),
      column("string", "userAgent", { size: 500 }),
    ],
    indexes: [
      { key: "sessionId_unique", type: "Unique", columns: ["sessionId"] },
    ],
  },
  {
    id: "user_history",
    name: "User History",
    permissions: [sdk.Permission.create("users")],
    rowSecurity: true,
    columns: [
      column("string", "userId", { size: 64, required: true }),
      column("string", "naatId", { size: 64, required: true }),
      column("integer", "watchedAt", { required: true, min: 0 }),
      column("boolean", "isRemoved", { required: true }),
      column("datetime", "clientUpdatedAt", { required: true }),
      column("string", "deviceId", { size: 64, required: true }),
      column("datetime", "updatedAt", { required: false }),
    ],
    indexes: [
      { key: "user_naat_idx", type: "Key", columns: ["userId", "naatId"] },
      { key: "user_updated_idx", type: "Key", columns: ["userId", "clientUpdatedAt"] },
    ],
  },
  {
    id: config.collections.voiceVariantsTable,
    name: "Voice Variants",
    permissions: noPermissions,
    columns: [
      column("string", "sourceAudioId", { size: 64, required: true }),
      column("string", "voicePreset", { size: 32, required: true }),
      column("string", "status", { size: 32, required: true }),
      column("string", "jobId", { size: 64, required: true }),
      column("string", "error", { size: 2000, required: false }),
      column("string", "outputAudioId", { size: 64, required: false }),
    ],
    indexes: [
      { key: "source_preset_idx", type: "Key", columns: ["sourceAudioId", "voicePreset"] },
      { key: "status_idx", type: "Key", columns: ["status"] },
    ],
  },
];

const bucketSpecs = [
  { id: config.buckets.audio, name: "Audio Files" },
  { id: config.buckets.cutAudio, name: "Cut Audio Files" },
];

function printPlan() {
  console.log(`${apply ? "APPLY" : "DRY RUN"} — Appwrite provisioning`);
  console.log(`Brand:    ${projectId}`);
  console.log(`Endpoint: ${config.endpoint}`);
  console.log(`Project:  ${config.projectId}`);
  console.log(`Database: ${config.databaseId}`);
  console.log(`Resources: database, ${tableSpecs.length} tables (columns + indexes), ${bucketSpecs.length} storage buckets`);
  if (!apply) console.log("No changes made. Add --apply to provision missing resources.");
  console.log("");
}

async function ensureDatabase() {
  try {
    await databases.get(config.databaseId);
    console.log(`= database ${config.databaseId}`);
  } catch (error) {
    if (error.code !== 404) throw error;
    if (apply) {
      try {
        await databases.create(config.databaseId, `${brand.app?.name || projectId} Database`, true);
        console.log(`+ database ${config.databaseId}`);
      } catch (err) {
        if (err.code !== 409) throw err;
        console.log(`= database ${config.databaseId}`);
      }
    } else {
      console.log(`+ database ${config.databaseId} (planned)`);
    }
  }
}

function createColumn(tableId, col) {
  const params = {
    databaseId: config.databaseId,
    tableId,
    key: col.key,
    required: col.required || false,
  };
  if (col.default !== undefined) params.xdefault = col.default;
  if (col.xdefault !== undefined) params.xdefault = col.xdefault;
  if (col.size !== undefined) params.size = col.size;
  if (col.min !== undefined) params.min = col.min;
  if (col.max !== undefined) params.max = col.max;

  const method = {
    string: "createStringColumn",
    integer: "createIntegerColumn",
    float: "createFloatColumn",
    boolean: "createBooleanColumn",
    datetime: "createDatetimeColumn",
  }[col.type];
  if (!method) throw new Error(`Unsupported column type '${col.type}'`);
  return tablesDB[method](params);
}

async function ensureColumn(tableId, col) {
  const existing = await listColumns(tableId);
  if (existing.some((item) => item.key === col.key)) return;
  try {
    await createColumn(tableId, col);
    console.log(`  + ${col.type} ${col.key}`);
  } catch (error) {
    if (error.code === 409) return;
    throw error;
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const columns = await listColumns(tableId);
    const current = columns.find((item) => item.key === col.key);
    if (!current || current.status === "available") return;
    if (current.status === "failed") {
      console.log(`! column ${tableId}.${col.key} failed (skipping)`);
      return;
    }
    await wait(1500);
  }
  console.log(`! timed out waiting for ${tableId}.${col.key} (skipping)`);
}

async function listColumns(tableId) {
  try {
    const table = await tablesDB.getTable({ databaseId: config.databaseId, tableId });
    return table.columns || [];
  } catch (error) {
    if (error.code !== 404) throw error;
    return [];
  }
}

async function listIndexes(tableId) {
  try {
    const result = await tablesDB.listIndexes({ databaseId: config.databaseId, tableId });
    return result.indexes || [];
  } catch (error) {
    if (error.code !== 404) throw error;
    return [];
  }
}

async function ensureIndex(tableId, index) {
  const existing = await listIndexes(tableId);
  if (existing.some((item) => item.key === index.key)) return;
  try {
    await tablesDB.createIndex({
      databaseId: config.databaseId,
      tableId,
      key: index.key,
      type: sdk.IndexType[index.type] || sdk.IndexType.Key,
      columns: index.columns || index.attributes || [],
      orders: index.orders || [],
    });
    console.log(`  + index ${index.key}`);
  } catch (error) {
    if (error.code === 409) return;
    console.log(`! index ${index.key} skipped: ${error.message}`);
  }
}

async function ensureTable(spec) {
  let created = false;
  try {
    await tablesDB.getTable({ databaseId: config.databaseId, tableId: spec.id });
    console.log(`= table ${spec.id}`);
  } catch (error) {
    if (error.code !== 404) throw error;
    if (!apply) {
      console.log(`+ table ${spec.id} (planned)`);
      for (const col of spec.columns) console.log(`  + ${col.type} ${col.key} (planned)`);
      for (const index of spec.indexes) console.log(`  + index ${index.key} (planned)`);
      return;
    }
    try {
      await tablesDB.createTable({
        databaseId: config.databaseId,
        tableId: spec.id,
        name: spec.name,
        permissions: spec.permissions,
        rowSecurity: spec.rowSecurity ?? false,
        enabled: true,
      });
      created = true;
      console.log(`+ table ${spec.id}`);
    } catch (err) {
      if (err.code !== 409) throw err;
      console.log(`= table ${spec.id}`);
    }
  }

  if (!apply) {
    for (const col of spec.columns) console.log(`  + ${col.type} ${col.key} (planned)`);
    for (const index of spec.indexes) console.log(`  + index ${index.key} (planned)`);
    return;
  }

  if (created) await wait(1500);
  for (const col of spec.columns) await ensureColumn(spec.id, col);
  for (const index of spec.indexes) await ensureIndex(spec.id, index);
}

async function ensureBucket(spec) {
  try {
    await storage.getBucket(spec.id);
    console.log(`= bucket ${spec.id}`);
  } catch (error) {
    if (error.code !== 404) throw error;
    if (!apply) {
      console.log(`+ bucket ${spec.id} (planned)`);
      return;
    }
    try {
      await storage.createBucket(
        spec.id,
        spec.name,
        publicRead,
        false,
        true,
        100 * 1024 * 1024,
        ["m4a", "mp4", "mpeg", "mp3", "aac", "wav"],
        sdk.Compression.None,
        false,
        true,
      );
      console.log(`+ bucket ${spec.id}`);
    } catch (err) {
      if (err.code !== 409) throw err;
      console.log(`= bucket ${spec.id}`);
    }
  }
}

async function main() {
  printPlan();
  if (!apply) return;

  await ensureDatabase();
  for (const table of tableSpecs) await ensureTable(table);
  for (const bucket of bucketSpecs) await ensureBucket(bucket);

  console.log("\nProvisioning complete.");
}

main().catch((error) => {
  console.error(`\nProvisioning failed: ${error.message || error}`);
  process.exit(1);
});
