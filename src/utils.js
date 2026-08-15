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

// 把单条音质转成用于搜索结果列表的短标签，便于一眼分辨音质高低。
// 规则：
//   - 无损格式 (flac/ape/wav)：按 size 判断母带级，否则标 "无损"。
//   - mp3 320kbps：标 "HQ 320"（高品质）。
//   - mp3 128kbps：标 "SQ 128"（标准）。
//   - 其它按 format/bitrate 生成可读短标签。
function formatQualityTag(quality) {
  const format = String(quality.format || "").toLowerCase();
  const bitrate = Number(quality.bitrate) || 0;

  if (["flac", "ape", "wav"].includes(format)) {
    const sizeRaw = String(quality.size || "").toUpperCase();
    const sizeMb = parseFloat(sizeRaw) || 0;
    if (sizeRaw.includes("MB") && sizeMb >= 30) {
      return `${format.toUpperCase()} 无损母带`;
    }
    return `${format.toUpperCase()} 无损`;
  }

  if (format === "mp3") {
    if (bitrate === 320) {
      return `HQ 320`;
    }
    if (bitrate === 128) {
      return `SQ 128`;
    }
    return `MP3 ${bitrate || "?"}`;
  }

  return quality.bitrate ? `${format.toUpperCase()} ${bitrate}` : (format.toUpperCase() || "未知");
}

// 给单条音质打一个等级分数，分数越高音质越好。
// 用于在搜索结果按钮上只展示"最高音质"那一个标签。
// 优先级：无损母带 > 无损 > MP3 320(HQ) > MP3 192 > MP3 128(SQ) > 其它按 bitrate 排。
function qualityRank(quality) {
  const format = String(quality.format || "").toLowerCase();
  const bitrate = Number(quality.bitrate) || 0;
  const sizeRaw = String(quality.size || "").toUpperCase();
  const sizeMb = parseFloat(sizeRaw) || 0;

  if (["flac", "ape", "wav"].includes(format)) {
    return sizeRaw.includes("MB") && sizeMb >= 30 ? 100 + bitrate / 1000 : 90 + bitrate / 1000;
  }
  if (format === "mp3") {
    if (bitrate === 320) return 50;
    if (bitrate === 192) return 40;
    if (bitrate === 128) return 30;
    return 20 + bitrate / 100;
  }
  return 10 + bitrate / 1000;
}

// 从一组音质里选出最高那一条，返回该条对应的短标签。
// 空数组返回空字符串，便于调用方判断是否要在按钮上加前缀。
function pickBestQualityTag(qualities) {
  if (!Array.isArray(qualities) || qualities.length === 0) {
    return "";
  }
  let best = qualities[0];
  let bestRank = qualityRank(best);
  for (let i = 1; i < qualities.length; i += 1) {
    const r = qualityRank(qualities[i]);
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
