function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDuration(seconds) {
  const total = Number(seconds) || 0;
  const minutes = Math.floor(total / 60);
  const remain = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remain).padStart(2, "0")}`;
}

function truncate(value, maxLength) {
  const text = String(value);
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLength - 1))}…`;
}

function formatQuality(quality) {
  const bitrate = quality.bitrate ? `${quality.bitrate}kbps` : "unknown";
  const size = quality.size || "unknown";
  return `${quality.format.toUpperCase()} ${bitrate} ${size}`;
}

// 把单条音质转成极简短标签，用于搜索结果列表/按钮/下载按钮。
// 只返回 FLAC / SQ / HQ / MP3 / APE / WAV 这种短字符，不带 bitrate/size 等多余信息。
//   - 无损格式 (flac/ape/wav)：直接用格式名大写，如 "FLAC"。
//   - mp3 320kbps：标 "HQ"（高品质）。
//   - mp3 128kbps：标 "SQ"（标准）。
//   - 其它 mp3 bitrate：标 "MP3"。
//   - 其它格式：用格式名大写，如 "OGG"。
function formatQualityTag(quality) {
  const format = String(quality.format || "").toLowerCase();
  const bitrate = Number(quality.bitrate) || 0;

  if (["flac", "ape", "wav"].includes(format)) {
    return format.toUpperCase();
  }

  if (format === "mp3") {
    if (bitrate === 320) {
      return "HQ";
    }
    if (bitrate === 128) {
      return "SQ";
    }
    return "MP3";
  }

  return format.toUpperCase() || "未知";
}

// 从一组音质里选出最高那一条，返回该条对应的短标签。
// 空数组返回空字符串，便于调用方判断是否要在按钮上加前缀。
// 优先级：无损(flac/ape/wav) > MP3 320(HQ) > 其它 MP3 > MP3 128(SQ) > 其它格式。
function pickBestQualityTag(qualities) {
  if (!Array.isArray(qualities) || qualities.length === 0) {
    return "";
  }
  const rank = (quality) => {
    const format = String(quality.format || "").toLowerCase();
    const bitrate = Number(quality.bitrate) || 0;
    if (["flac", "ape", "wav"].includes(format)) {
      return 100 + bitrate / 1000;
    }
    if (format === "mp3") {
      if (bitrate === 320) return 50;
      if (bitrate === 128) return 30;
      return 40;
    }
    return 10;
  };
  let best = qualities[0];
  let bestRank = rank(best);
  for (let i = 1; i < qualities.length; i += 1) {
    const r = rank(qualities[i]);
    if (r > bestRank) {
      best = qualities[i];
      bestRank = r;
    }
  }
  return formatQualityTag(best);
}

function sanitizeFilename(value) {
  return String(value)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
}

module.exports = {
  escapeHtml,
  formatDuration,
  truncate,
  formatQuality,
  formatQualityTag,
  pickBestQualityTag,
  sanitizeFilename,
};
