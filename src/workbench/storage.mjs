export function scopedStorage(area, tool) {
  function key(exhibitId) {
    return `storyroute:workbench:1:${tool}:${exhibitId}`;
  }

  return {
    read(exhibitId, hydrate, fallback) {
      try {
        const stored = area.getItem(key(exhibitId));
        return stored === null ? fallback() : hydrate(JSON.parse(stored));
      } catch {
        return fallback();
      }
    },
    write(exhibitId, value) {
      try {
        area.setItem(key(exhibitId), JSON.stringify(value));
      } catch {
        throw new Error("当前浏览器未能保存改动，请检查本地存储后重试。");
      }
    },
  };
}

export function boundedText(value, field, max, { optional = false } = {}) {
  if (typeof value !== "string") throw new Error(`${field}必须为文本。`);
  const text = value.trim();
  if ((!optional && text.length === 0) || text.length > max || text.includes("\u0000")) {
    throw new Error(`${field}需符合长度限制（最多 ${max} 字）。`);
  }
  return text;
}

export function distinctBy(items, key, limit, message) {
  if (!Array.isArray(items) || items.length > limit) throw new Error(message);
  const keys = items.map(key);
  if (keys.length !== new Set(keys).size) throw new Error(message);
  return items;
}

export function whole(value, label, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label}应在 ${min} 至 ${max} 之间。`);
  }
  return value;
}
