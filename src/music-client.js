const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const { pipeline } = require("stream/promises");
const vm = require("vm");

const { sanitizeFilename } = require("./utils");

function calculateChallengeFallback(input) {
  let value = 1;
  const sum = input.reduce((acc, item) => acc + item, 0);
  let rounds = (6 + input.length + sum) % 6 + 6;

  while (rounds > 0) {
    value *= 6;
    rounds -= 1;
  }

  if (value < 6666) {
    value *= input.length;
  }
  if (value > 0x3f940aa) {
    value = Math.floor(value / input.length);
  }

  for (let index = 0; index < input.length; index += 1) {
    value += Math.pow(input[index], 3);
    value ^= index;
    value ^= input[index] + index;
  }

  const result = [];
  while (value > 0) {
    result.unshift(value & 63);
    value >>= 6;
  }
  return result;
}

function decodeCbkRedirect(html) {
  const scriptMatch = html.match(/<script language='javascript'>([\s\S]*?)<\/script>/i);
  if (!scriptMatch) {
    return null;
  }

  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(scriptMatch[1], context);

  const redirectKey = Object.keys(context).find((key) => key.startsWith("cbk_defender_"));
  return redirectKey ? context[redirectKey] : null;
}

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }

  setFromHeader(header) {
    if (!header) {
      return;
    }

    const values = Array.isArray(header) ? header : [header];
    for (const value of values) {
      const firstPart = value.split(";")[0];
      const separatorIndex = firstPart.indexOf("=");
      if (separatorIndex > 0) {
        this.cookies.set(firstPart.slice(0, separatorIndex), firstPart.slice(separatorIndex + 1));
      }
    }
  }

  set(name, value) {
    this.cookies.set(name, value);
  }

  header(extra = {}) {
    const merged = new Map(this.cookies);
    for (const [name, value] of Object.entries(extra)) {
      merged.set(name, value);
    }
    return Array.from(merged.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }
}

class MusicClient {
  constructor(options) {
    this.baseUrl = "https://flac.music.hi.cn";
    this.challengeHost = "https://challenge.rivers.chaitin.cn";
    this.defaultPlatform = options.defaultPlatform;
    this.searchPlatforms = options.searchPlatforms;
    this.searchResultLimit = options.searchResultLimit;
    this.requestTimeoutMs = options.requestTimeoutMs;
    this.downloadDir = options.downloadDir;
    this.userAgent =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36";
    this.cookieJar = new CookieJar();
  }

  absoluteUrl(pathname) {
    return new URL(pathname, this.baseUrl).toString();
  }

  isSafeLineResponse(response) {
    return (
      response.status === 468 ||
      response.text.includes("SafeLineChallenge(") ||
      response.text.includes("challenge/v2/challenge.js")
    );
  }

  async sleep(ms) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async fetchWithTimeout(url, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
    }, this.requestTimeoutMs);

    try {
      return await fetch(url, {
        ...options,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  async rawRequest(pathname, options = {}) {
    const headers = {
      "accept-language": "zh-CN,zh;q=0.9",
      "user-agent": this.userAgent,
      ...(options.headers || {}),
    };

    if (!headers.cookie) {
      const cookie = this.cookieJar.header();
      if (cookie) {
        headers.cookie = cookie;
      }
    }

    const response = await this.fetchWithTimeout(this.absoluteUrl(pathname), {
      ...options,
      redirect: "manual",
      headers,
    });

    this.cookieJar.setFromHeader(response.headers.get("set-cookie"));

    const text = await response.text();
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      text,
    };
  }

  async solveSafeLine(html) {
    const clientId = (html.match(/SafeLineChallenge\("([^"]+)"/) || [])[1];
    if (!clientId) {
      throw new Error("Could not extract SafeLine client ID.");
    }

    this.cookieJar.set("sl-challenge-server", "cloud");

    const issueResponse = await this.fetchWithTimeout(`${this.challengeHost}/challenge/v2/api/issue`, {
      method: "POST",
      headers: {
        accept: "*/*",
        "content-type": "application/json",
        origin: this.baseUrl,
        referer: `${this.baseUrl}/`,
        "user-agent": this.userAgent,
      },
      body: JSON.stringify({
        client_id: clientId,
        level: 1,
      }),
    });
    const issuePayload = await issueResponse.json();
    if (issuePayload.code !== 200 || !issuePayload.data) {
      throw new Error("SafeLine issue request failed.");
    }

    const verifyResponse = await this.fetchWithTimeout(`${this.challengeHost}/challenge/v2/api/verify`, {
      method: "POST",
      headers: {
        accept: "*/*",
        "content-type": "application/json",
        origin: this.baseUrl,
        referer: `${this.baseUrl}/`,
        "user-agent": this.userAgent,
      },
      body: JSON.stringify({
        issue_id: issuePayload.data.issue_id,
        result: calculateChallengeFallback(issuePayload.data.data),
        serials: [],
        client: {
          userAgent: this.userAgent,
          platform: "Win32",
          language: "zh-CN,zh,en-US,en",
          vendor: "Google Inc.",
          screen: [1920, 1080],
          visitorId: crypto.randomBytes(16).toString("hex"),
          score: 0,
          target: [],
        },
      }),
    });
    const verifyPayload = await verifyResponse.json();
    if (verifyPayload.code !== 200 || !verifyPayload.data?.jwt) {
      throw new Error("SafeLine verify request failed.");
    }

    this.cookieJar.set("sl-challenge-jwt", verifyPayload.data.jwt);
  }

  async request(pathname, options = {}) {
    let lastError = null;

    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const response = await this.rawRequest(pathname, options);

        const cbkRedirect = decodeCbkRedirect(response.text);
        if (cbkRedirect) {
          await this.rawRequest(cbkRedirect, {
            headers: {
              referer: this.absoluteUrl(pathname),
            },
          });
          continue;
        }

        if (this.isSafeLineResponse(response)) {
          await this.solveSafeLine(response.text);
          continue;
        }

        if (response.status >= 300 && response.status < 400 && response.headers.location) {
          continue;
        }

        return response;
      } catch (error) {
        lastError = error;
        await this.sleep(500 * (attempt + 1));
      }
    }

    throw lastError || new Error(`Request failed for path: ${pathname}`);
  }

  async requestJson(action, params) {
    const body = new URLSearchParams(params).toString();
    const response = await this.request(`/ajax.php?act=${action}`, {
      method: "POST",
      headers: {
        accept: "application/json, text/javascript, */*; q=0.01",
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        origin: this.baseUrl,
        referer: `${this.baseUrl}/`,
        "x-requested-with": "XMLHttpRequest",
      },
      body,
    });

    try {
      return JSON.parse(response.text);
    } catch (error) {
      throw new Error(`Failed to parse JSON for action "${action}".`);
    }
  }

  normalizeTrack(track, platform) {
    return {
      id: String(track.id),
      name: track.name || "Unknown",
      artist: track.artist || "Unknown",
      albumName: track.album_name || "Unknown",
      albumId: track.album_id ? String(track.album_id) : "",
      artistId: track.artist_id ? String(track.artist_id) : "",
      picUrl: track.pic_url || "",
      duration: Number(track.duration) || 0,
      qualities: Array.isArray(track.minfo) ? track.minfo : [],
      platform,
      time: track.time || "",
      sign: track.sign || "",
      link: track.link || "",
      raw: track,
    };
  }

  pickPreviewQuality(track) {
    const qualities = Array.isArray(track.qualities) ? track.qualities : [];
    return (
      qualities.find((item) => item.format === "mp3" && item.bitrate === "320") ||
      qualities.find((item) => item.format === "mp3") ||
      qualities[0] ||
      null
    );
  }

  async searchSongs(keyword) {
    const normalizedKeyword = keyword.trim();
    if (!normalizedKeyword) {
      return [];
    }

    const uniquePlatforms = [];
    for (const platform of this.searchPlatforms) {
      if (!uniquePlatforms.includes(platform)) {
        uniquePlatforms.push(platform);
      }
    }

    for (const platform of uniquePlatforms) {
      const payload = await this.requestJson("search", {
        platform,
        keyword: normalizedKeyword,
        page: "1",
        size: String(this.searchResultLimit),
      });

      if (payload.code !== 0) {
        continue;
      }

      const list = payload.data?.list || [];
      if (list.length > 0) {
        return list.map((track) => this.normalizeTrack(track, platform));
      }
    }

    return [];
  }

  async getDownloadUrl(track, quality) {
    const payload = await this.requestJson("getUrl", {
      platform: track.platform,
      songid: track.id,
      format: quality.format,
      bitrate: quality.bitrate,
      time: track.time,
      sign: track.sign,
    });

    if (payload.code !== 0 || !payload.data?.url) {
      throw new Error(payload.msg || "Failed to get download URL.");
    }

    return payload.data.url;
  }

  buildDownloadFilename(track, quality) {
    const artist = sanitizeFilename(track.artist || "Unknown Artist");
    const song = sanitizeFilename(track.name || "Unknown Song");
    const bitrate = quality.bitrate ? `${quality.bitrate}kbps` : "unknown";
    const ext = sanitizeFilename(quality.format || "bin") || "bin";
    const base = `${artist} - ${song} [${bitrate}].${ext}`;

    if (base.length <= 180) {
      return base;
    }

    return `${artist.slice(0, 60)} - ${song.slice(0, 90)} [${bitrate}].${ext}`;
  }

  async downloadTrack(track, quality) {
    if (!this.downloadDir) {
      return null;
    }

    await fsp.mkdir(this.downloadDir, { recursive: true });

    const downloadUrl = await this.getDownloadUrl(track, quality);
    const filename = this.buildDownloadFilename(track, quality);
    const filePath = path.join(this.downloadDir, filename);

    const response = await this.fetchWithTimeout(downloadUrl, {
      headers: {
        "user-agent": this.userAgent,
      },
    });

    if (!response.ok || !response.body) {
      throw new Error(`Failed to download file: ${response.status}`);
    }

    await pipeline(response.body, fs.createWriteStream(filePath));

    return {
      filePath,
      filename,
      downloadUrl,
    };
  }

  async getLyric(track) {
    const payload = await this.requestJson("getLyric", {
      platform: track.platform,
      songid: track.id,
    });

    if (payload.code !== 0) {
      throw new Error(payload.msg || "Failed to get lyric.");
    }

    return payload.data || "";
  }
}

module.exports = {
  MusicClient,
};
