#!/usr/bin/env node

/**
 * Ingest videos from a YouTube channel into a brand's TablesDB naats table.
 *
 * Examples:
 *   node scripts/ingest-channel-videos.js --projects asad-raza-attari --channel-id UCAIB0Id_09CjJuzm8pwoo6w
 *   node scripts/ingest-channel-videos.js --projects asad-raza-attari --channel-id UCAIB0Id_09CjJuzm8pwoo6w --max-videos 50 --apply
 *
 * Uses YOUTUBE_API_KEY (or YOUTUBE_API_KEY_<BRAND_ID>) and the brand's
 * .env.<brand-id> Appwrite API key. Dry run by default; pass --apply to write.
 */

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");
const dotenv = require("dotenv");
const { Client, TablesDB, ID, Query } = require("node-appwrite");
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
  node scripts/ingest-channel-videos.js                    # interactive prompts
  node scripts/ingest-channel-videos.js --interactive      # interactive prompts
  node scripts/ingest-channel-videos.js --projects <brand,...> --channel-id <youtube-id> [--channel-name <name>] [--max-videos <n>] [--apply]

Options:
  --projects       Comma-separated brand IDs or interactive numbers
  --channel-id     YouTube channel ID (UC...)
  --channel-name   Optional display name override
  --max-videos     Maximum uploads to fetch (default 500)
  --max-duration-seconds  Optional maximum video duration in seconds
  --other          true|false for the channels row isOther flag
  --apply          Write rows to TablesDB (default is dry run)
  --help           Show this help`);
}

if (args.includes("--help") || args.includes("-h")) {
  usage();
  process.exit(0);
}

function envValueFor(projectId, key) {
  const specific = `${key}_${projectId.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}`;
  if (process.env[specific]) return process.env[specific];
  const generic = `${key}_${projectId.replace(/-/g, "_").toUpperCase()}`;
  if (process.env[generic]) return process.env[generic];

  for (const envFile of [
    path.resolve(`.env.${projectId}`),
    path.resolve(`apps/mobile/.env.${projectId}`),
  ]) {
    if (!fs.existsSync(envFile)) continue;
    const values = dotenv.parse(fs.readFileSync(envFile));
    if (values[key]) return values[key];
  }
  if (projectIds.length === 1 && process.env[key]) return process.env[key];
  return process.env[key] || undefined;
}

function appwriteKeyFor(projectId) {
  const specific = `APPWRITE_API_KEY_${projectId.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}`;
  if (process.env[specific]) return process.env[specific];

  for (const envFile of [
    path.resolve(`.env.${projectId}`),
    path.resolve(`apps/mobile/.env.${projectId}`),
  ]) {
    if (!fs.existsSync(envFile)) continue;
    const values = dotenv.parse(fs.readFileSync(envFile));
    if (values.APPWRITE_API_KEY) return values.APPWRITE_API_KEY;
  }
  throw new Error(`No Appwrite API key found for ${projectId}; set ${specific} or add it to .env.${projectId}.`);
}

function parseDuration(duration) {
  const match = String(duration || "").match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return 0;
  return (
    parseInt(match[1] || "0", 10) * 3600 +
    parseInt(match[2] || "0", 10) * 60 +
    parseInt(match[3] || "0", 10)
  );
}

function parseInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`${label} must be a positive whole number.`);
  }
  return number;
}

async function youtubeGet(url, apiKey, label) {
  const response = await fetch(`${url}${url.includes("?") ? "&" : "?"}key=${apiKey}`);
  if (!response.ok) {
    throw new Error(`${label}: YouTube API error ${response.status} ${response.statusText}`);
  }
  const data = await response.json();
  if (data.error) {
    throw new Error(`${label}: ${data.error.message || "YouTube API error"}`);
  }
  return data;
}

async function getShortsVideoIds(channelId, apiKey) {
  const shortsPlaylistId = channelId.replace(/^UC/, "UUSH");
  const shortsIds = new Set();
  let pageToken = null;

  try {
    do {
      const url = `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${shortsPlaylistId}&maxResults=50${pageToken ? `&pageToken=${pageToken}` : ""}`;
      const data = await youtubeGet(url, apiKey, "Shorts playlist");
      for (const item of data.items || []) {
        if (item.contentDetails?.videoId) shortsIds.add(item.contentDetails.videoId);
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
  } catch (error) {
    console.log(`- Shorts lookup skipped: ${error.message}`);
  }
  return shortsIds;
}

async function fetchChannelVideos(channelId, apiKey, maxVideos) {
  const base = "https://www.googleapis.com/youtube/v3";
  let channelName;
  let uploadsPlaylistId;

  if (apiKey) {
    const channelData = await youtubeGet(
      `${base}/channels?part=contentDetails,snippet&id=${channelId}`,
      apiKey,
      "Channel lookup",
    );
    const channel = channelData.items?.[0];
    if (!channel) throw new Error(`YouTube channel not found: ${channelId}`);
    channelName = channel.snippet.title;
    uploadsPlaylistId = channel.contentDetails.relatedPlaylists.uploads;
  } else {
    const page = await fetch(`https://www.youtube.com/channel/${channelId}/videos`);
    if (!page.ok) throw new Error(`YouTube channel page error ${page.status}`);
    const html = await page.text();
    const keyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
    if (!keyMatch) throw new Error("Could not read YouTube page API key");
    apiKey = keyMatch[1];

    const channelMatch = html.match(/"channelMetadataRenderer":\{"title":"([^"]+)"/);
    channelName = channelMatch ? channelMatch[1].replace(/\\u0026/g, "&") : "";
    const uploadsMatch =
      html.match(/"browseId":"(UU[A-Za-z0-9_-]+)"/) ||
      html.match(/"externalId":"(UU[A-Za-z0-9_-]+)"/);
    if (uploadsMatch) {
      uploadsPlaylistId = uploadsMatch[1];
    } else {
      const browseResponse = await fetch(
        `https://www.youtube.com/youtubei/v1/browse?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            context: { client: { clientName: "WEB", clientVersion: "2.20250312.04.00" } },
            browseId: channelId,
          }),
        },
      );
      if (!browseResponse.ok) {
        throw new Error(`YouTube browse error ${browseResponse.status}`);
      }
      const browseData = await browseResponse.json();
      const tabs = browseData.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
      const videosTab = tabs.find((tab) => tab.tabRenderer?.title === "Videos");
      uploadsPlaylistId =
        videosTab?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]
          ?.itemSectionRenderer?.contents?.[0]?.shelfRenderer?.endpoint
          ?.browseEndpoint?.browseId;
      channelName ||=
        browseData.metadata?.channelMetadataRenderer?.title || "";
    }
    if (!uploadsPlaylistId) {
      throw new Error(`Could not find uploads playlist for ${channelId}`);
    }
  }

  const shortsIds = await getShortsVideoIds(channelId, apiKey);

  const playlistItems = [];
  let pageToken = null;
  do {
    const data = await youtubeGet(
      `${base}/playlistItems?part=contentDetails&playlistId=${uploadsPlaylistId}&maxResults=${Math.min(50, maxVideos)}${pageToken ? `&pageToken=${pageToken}` : ""}`,
      apiKey,
      "Uploads playlist",
    );
    playlistItems.push(...(data.items || []));
    pageToken = data.nextPageToken;
  } while (pageToken && playlistItems.length < maxVideos);

  const limitedItems = playlistItems.slice(0, maxVideos);
  const videos = [];

  for (let i = 0; i < limitedItems.length; i += 50) {
    const ids = limitedItems
      .slice(i, i + 50)
      .map((item) => item.contentDetails?.videoId)
      .filter(Boolean)
      .join(",");
    if (!ids) continue;

    const data = await youtubeGet(
      `${base}/videos?part=contentDetails,snippet,statistics&id=${ids}`,
      apiKey,
      "Video details",
    );
    for (const video of data.items || []) {
      if (shortsIds.has(video.id)) continue;
      videos.push({
        youtubeId: video.id,
        title: video.snippet.title,
        thumbnail:
          video.snippet.thumbnails?.high?.url ||
          video.snippet.thumbnails?.medium?.url ||
          video.snippet.thumbnails?.default?.url ||
          "",
        durationSeconds: parseDuration(video.contentDetails.duration),
        duration: parseDuration(video.contentDetails.duration),
        thumbnailUrl:
          video.snippet.thumbnails?.high?.url ||
          video.snippet.thumbnails?.medium?.url ||
          video.snippet.thumbnails?.default?.url ||
          "",
        uploadDate: video.snippet.publishedAt,
        views: parseInt(video.statistics?.viewCount || "0", 10),
      });
    }
  }

  return { channelId, channelName, uploadsPlaylistId, videos };
}

async function existingRowsMap(tablesDB, databaseId, tableId) {
  const map = new Map();
  let offset = 0;
  const limit = 100;
  while (true) {
    const response = await tablesDB.listRows({
      databaseId,
      tableId,
      queries: [Query.limit(limit), Query.offset(offset)],
    });
    const rows = response.rows || [];
    for (const row of rows) {
      if (row.youtubeId) {
        map.set(row.youtubeId, {
          $id: row.$id,
          title: row.title,
          channelName: row.channelName,
          thumbnail: row.thumbnail,
          thumbnailUrl: row.thumbnailUrl,
          duration: row.duration,
          durationSeconds: row.durationSeconds,
          uploadDate: row.uploadDate,
          views: row.views || 0,
        });
      }
    }
    if (rows.length < limit) break;
    offset += limit;
  }
  return map;
}

function rowNeedsUpdate(current, data) {
  return (
    current.title !== data.title ||
    current.channelName !== data.channelName ||
    current.thumbnail !== data.thumbnail ||
    current.thumbnailUrl !== data.thumbnailUrl ||
    Number(current.duration) !== data.duration ||
    Number(current.durationSeconds) !== data.durationSeconds ||
    new Date(current.uploadDate || 0).getTime() !== new Date(data.uploadDate || 0).getTime() ||
    Number(current.views || 0) !== data.views
  );
}

async function ingestForBrand(brand, options, rowData, apply) {
  const { databaseId, naatsCollectionId, channelsCollectionId } = brand.appwrite;
  const client = new Client()
    .setEndpoint(brand.appwrite.endpoint)
    .setProject(brand.appwrite.projectId)
    .setKey(appwriteKeyFor(options.projectId));
  const tablesDB = new TablesDB(client);

  const existing = await existingRowsMap(tablesDB, databaseId, naatsCollectionId);
  const summary = { added: 0, updated: 0, unchanged: 0, filtered: 0 };

  for (const video of rowData.videos) {
    if (video.durationSeconds < 60 || video.durationSeconds > 3600) {
      summary.filtered++;
      continue;
    }
    if (options.maxDurationSeconds && video.durationSeconds > options.maxDurationSeconds) {
      summary.filtered++;
      continue;
    }

    const data = {
      title: video.title,
      youtubeId: video.youtubeId,
      channelId: rowData.channelId,
      channelName: options.channelName || rowData.channelName,
      thumbnail: video.thumbnail,
      thumbnailUrl: video.thumbnailUrl,
      duration: video.durationSeconds,
      durationSeconds: video.durationSeconds,
      uploadDate: video.uploadDate,
      views: video.views,
    };

    const current = existing.get(video.youtubeId);
    if (current) {
      if (rowNeedsUpdate(current, data)) {
        if (apply) {
          await tablesDB.updateRow({
            databaseId,
            tableId: naatsCollectionId,
            rowId: current.$id,
            data,
          });
        }
        summary.updated++;
      } else {
        summary.unchanged++;
      }
    } else {
      if (apply) {
        await tablesDB.createRow({
          databaseId,
          tableId: naatsCollectionId,
          rowId: ID.unique(),
          data,
        });
      }
      summary.added++;
    }
  }

  let channelAction = "unchanged";
  if (apply && channelsCollectionId) {
    const channelResponse = await tablesDB.listRows({
      databaseId,
      tableId: channelsCollectionId,
      queries: [Query.equal("channelId", rowData.channelId)],
    });
    const channelRow = channelResponse.rows?.[0];
    const channelData = {
      channelId: rowData.channelId,
      channelName: options.channelName || rowData.channelName,
      naatCount: summary.added + existing.size,
      lastUpdated: new Date().toISOString(),
      ...(options.isOther === undefined ? {} : { isOther: options.isOther }),
      type: "channel",
    };
    if (channelRow) {
      await tablesDB.updateRow({
        databaseId,
        tableId: channelsCollectionId,
        rowId: channelRow.$id,
        data: channelData,
      });
      channelAction = "updated";
    } else {
      await tablesDB.createRow({
        databaseId,
        tableId: channelsCollectionId,
        rowId: ID.unique(),
        data: channelData,
      });
      channelAction = "created";
    }
  }

  return { summary, channelAction };
}

async function listAppwriteChannels(brand, apiKey) {
  const client = new Client()
    .setEndpoint(brand.appwrite.endpoint)
    .setProject(brand.appwrite.projectId)
    .setKey(apiKey);
  const tablesDB = new TablesDB(client);
  const response = await tablesDB.listRows({
    databaseId: brand.appwrite.databaseId,
    tableId: brand.appwrite.channelsCollectionId,
    queries: [Query.limit(100)],
  });
  return response.rows || [];
}

async function collectInput() {
  const input = {
    projectArg: getArg("projects"),
    channelId: getArg("channel-id"),
    channelName: getArg("channel-name"),
    maxVideos: getArg("max-videos"),
    maxDurationSeconds: getArg("max-duration-seconds"),
    other: getArg("other"),
    apply: args.includes("--apply"),
    interactive: args.includes("--interactive"),
  };
  input.interactive ||= input.projectArg === undefined;
  if (!input.interactive) return input;
  if (!stdin.isTTY) {
    throw new Error("Interactive mode needs a terminal. Supply all CLI options instead.");
  }

  const rl = readline.createInterface({ input: stdin, output: stdout });
  const ask = async (question, current) => {
    const answer = (await rl.question(`${question}${current ? ` [${current}]` : ""}: `)).trim();
    return answer || current || "";
  };
  try {
    console.log("Registered brands:");
    projectIds.forEach((id, index) => console.log(`  ${index + 1}. ${id}`));
    input.projectArg = await ask("Target brand IDs (comma-separated; IDs or numbers)", input.projectArg);

    const projectId = projectIds[Number(input.projectArg) - 1] || input.projectArg.split(",")[0]?.trim();
    const brand = getProject(projectId);
    const channels = await listAppwriteChannels(brand, appwriteKeyFor(projectId));
    if (!channels.length) {
      throw new Error(`No channels found in Appwrite for ${projectId}. Add one with npm run channel:add first.`);
    }
    console.log(`\nChannels in Appwrite (${projectId}):`);
    channels.forEach((row, index) => {
      console.log(`  ${index + 1}. ${row.channelName || "(unnamed)"} — ${row.channelId}`);
    });
    const choice = await ask("Select a channel number", "1");
    const selected = channels[Number(choice) - 1];
    if (!selected) throw new Error(`Invalid channel selection: ${choice}`);
    input.channelId = selected.channelId;
    input.channelName = input.channelName || selected.channelName || "";
    input.other = input.other || String(selected.isOther ?? false);
    input.maxVideos = await ask("Maximum videos to fetch", input.maxVideos || "500");
    input.maxDurationSeconds = await ask(
      "Maximum duration in seconds (blank for default 3600s)",
      input.maxDurationSeconds,
    );
    input.other = await ask("Other/non-official channel? (true/false, blank to keep existing)", input.other);
    input.apply = parseBoolean(await ask("Apply changes? (yes/no)", input.apply ? "yes" : "no"), "Apply");
    return input;
  } finally {
    rl.close();
  }
}

function parseBoolean(value, label) {
  const normalized = String(value).trim().toLowerCase();
  if (["true", "yes", "y"].includes(normalized)) return true;
  if (["false", "no", "n"].includes(normalized)) return false;
  throw new Error(`${label} must be true/false or yes/no.`);
}

async function main() {
  const input = await collectInput();
  const maxVideos = input.maxVideos ? parseInteger(input.maxVideos, "--max-videos") : 500;
  const maxDurationArg = input.maxDurationSeconds;
  const apply = input.apply;

  if (!input.projectArg || !input.channelId) {
    usage();
    process.exit(1);
  }
  if (!/^[A-Za-z0-9_-]{1,36}$/.test(input.channelId)) {
    throw new Error("Channel ID must be 1-36 letters, digits, _ or -.");
  }

  const projectList = [...new Set(input.projectArg.split(",").map((v) => {
    const token = v.trim();
    const numericChoice = /^\d+$/.test(token) ? projectIds[Number(token) - 1] : undefined;
    return numericChoice || token;
  }).filter(Boolean))];
  for (const id of projectList) {
    if (!projectIds.includes(id)) {
      throw new Error(`Unknown brand "${id}". Available: ${projectIds.join(", ")}`);
    }
  }

  console.log(`${apply ? "APPLY" : "DRY RUN"} — ingest channel ${input.channelId}`);
  for (const projectId of projectList) {
    const brand = getProject(projectId);
    const apiKey = envValueFor(projectId, "YOUTUBE_API_KEY");
    if (!apiKey) {
      throw new Error(`No YOUTUBE_API_KEY found for ${projectId}; set YOUTUBE_API_KEY_${projectId.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()} or add it to .env.${projectId}.`);
    }

    console.log(`\n[${projectId}] Fetching YouTube videos...`);
    const rowData = await fetchChannelVideos(input.channelId, apiKey, maxVideos);
    console.log(`[${projectId}] Channel: ${rowData.channelName} (${rowData.videos.length} video(s))`);

    const options = {
      projectId,
      channelName: input.channelName,
      maxDurationSeconds: maxDurationArg ? parseInteger(maxDurationArg, "--max-duration-seconds") : undefined,
      isOther: input.other === undefined || input.other === "" ? undefined : parseBoolean(input.other, "Other"),
    };
    const { summary, channelAction } = await ingestForBrand(brand, options, rowData, apply);
    console.log(`[${projectId}] added=${summary.added} updated=${summary.updated} unchanged=${summary.unchanged} filtered=${summary.filtered} channel=${channelAction}`);
  }

  if (!apply) console.log("\nNo changes made. Add --apply to write rows.");
}

main().catch((error) => {
  console.error(`\nIngestion failed: ${error.message || error}`);
  process.exit(1);
});
