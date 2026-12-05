import { endpoint } from "../catalog/pack.mjs";
import { boundedText, distinctBy, whole } from "../workbench/storage.mjs";

const pageSizes = ["two", "four", "eight"];
const entryKinds = ["entry", "place", "stop"];
const maxSheets = 18;
const languageLabel = { "zh-CN": "简体中文", en: "English" };

export function formatGuideLanguage(value) {
  return languageLabel[value] ?? value;
}

export function guideSources(pack) {
  const kindById = (name, list) => list.map(row => ({ ...row, kind: name, key: name + "/" + row.id }));
  const legs = new Map(pack.legs.map(leg => [leg.id, leg]));
  const places = new Map(pack.places.map(place => [place.id, place]));
  return [
    ...kindById("entry", pack.entries.map(entry => {
      const leg = legs.get(entry.legId);
      return { ...entry, place: places.get(endpoint(leg, entry.direction, false)).title, leg: leg.title };
    })),
    ...kindById("place", pack.places.map(place => ({
      ...place, connections: pack.legs.filter(leg => [leg.from, leg.to].includes(place.id)).map(item => item.title),
    }))),
    ...kindById("stop", pack.stops.map(stop => ({ ...stop, leg: legs.get(stop.legId).title }))),
  ];
}

function captionFor(source, lang, primary, allowFallback) {
  const own = source.tracks[lang];
  if (!own && !allowFallback) return { requested: lang, actual: "", caption: "" };
  const actual = own ? lang : primary;
  return { requested: lang, actual, caption: (own ?? source.tracks[primary]).caption };
}

export function guideCard(source, languages, primary, allowFallback) {
  const common = { key: source.key, kind: source.kind, title: source.title };
  if (source.kind === "entry") {
    return { ...common, facts: [`从 ${source.place} 出发`, source.leg, source.direction === 1 ? "正向" : "反向"], tracks: [] };
  }
  if (source.kind === "place") {
    return { ...common, facts: [`地图坐标 ${source.x}, ${source.y}`, ...source.connections], tracks: [] };
  }
  return { ...common, facts: [source.leg], tracks: languages.map(lang => captionFor(source, lang, primary, allowFallback)) };
}

function languageCode(value, optional = false) {
  if (optional && value === "") return value;
  if (typeof value !== "string" || !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(value)) throw new Error("指引语言无效。");
  return value;
}

function optionsFrom(settings) {
  if (!pageSizes.includes(settings.pageSize)) throw new Error("请选择有效版式。");
  const languageList = distinctBy(settings.languages, code => languageCode(code), 2, "每页支持一个或两个不同语种。")
    .map(value => languageCode(value));
  if (!languageList.length) throw new Error("请选择至少一种讲解语言。");
  return {
    title: boundedText(settings.title, "指引标题", 90),
    notice: boundedText(settings.notice, "公开提示", 450, { optional: true }),
    pageSize: settings.pageSize,
    languages: languageList,
    allowFallback: settings.allowFallback === true,
  };
}

export function composeGuide(pack, settings) {
  const template = optionsFrom(settings);
  if (template.languages.some(lang => !pack.languages.includes(lang))) throw new Error("选择了场馆尚不支持的语言。");
  const sources = new Map(guideSources(pack).map(source => [source.key, source]));
  const keys = distinctBy(settings.keys, key => key, 80, "卡片编号重复或超出 80 张。");
  if (!keys.length) throw new Error("请至少选择一张指引卡。");
  return {
    ...template,
    exhibitId: pack.id,
    exhibitTitle: pack.title,
    revision: pack.revision,
    cards: keys.map(key => {
      const source = sources.get(key);
      if (!source) throw new Error("有卡片已从当前场馆包移除。");
      return guideCard(source, template.languages, pack.primary, template.allowFallback);
    }),
  };
}

export function paginateGuide(guide) {
  const count = { two: 2, four: 4, eight: 8 }[guide.pageSize];
  const pages = [];
  for (let index = 0; index < guide.cards.length; index += count) {
    pages.push(guide.cards.slice(index, index + count));
  }
  return pages;
}

function readCard(raw) {
  if (!entryKinds.includes(raw?.kind)) throw new Error("指引卡类型无效。");
  const key = boundedText(raw.key, "指引卡编号", 100);
  if (!Array.isArray(raw.facts) || raw.facts.length > 250) throw new Error("指引卡字段过多。");
  const facts = raw.facts;
  const tracks = distinctBy(raw.tracks, track => track?.requested, 2, "指引卡语轨重复或过多。");
  return {
    key,
    kind: raw.kind,
    title: boundedText(raw.title, "指引卡标题", 500),
    facts: facts.map(value => boundedText(value, "指引文字", 520)),
    tracks: tracks.map(track => ({
      requested: languageCode(track.requested),
      actual: languageCode(track.actual, true),
      caption: boundedText(track.caption, "公开语稿", 500, { optional: true }),
    })),
  };
}

export function readGuide(raw, exhibitId) {
  if (raw?.exhibitId !== exhibitId) throw new Error("打印指引来自另一座场馆。");
  const guide = optionsFrom(raw);
  const cards = distinctBy(raw.cards, card => card?.key, 80, "指引卡编号重复或数量超限。").map(readCard);
  if (!cards.length) throw new Error("指引缺少卡片。");
  return {
    ...guide,
    id: boundedText(raw.id, "指引存档编号", 100),
    exhibitId,
    exhibitTitle: boundedText(raw.exhibitTitle, "场馆标题", 500),
    revision: whole(raw.revision, "现场版本", 1, Number.MAX_SAFE_INTEGER),
    cards,
  };
}

export function readGuideArchive(raw, exhibitId) {
  if (raw?.schema !== 1 || raw.exhibitId !== exhibitId) throw new Error("打印存档场馆无效。");
  const guides = distinctBy(raw.guides, row => row?.id, maxSheets, "指引存档编号重复或数量超限。");
  return { schema: 1, exhibitId, guides: guides.map(guide => readGuide(guide, exhibitId)) };
}

export function archiveGuide(archive, guide, id) {
  if (archive.guides.length >= maxSheets) throw new Error("打印存档已满，请下载旧指引后清理。");
  if (archive.guides.some(item => item.id === id)) throw new Error("打印存档编号重复。");
  const snapshot = readGuide({ ...guide, id }, archive.exhibitId);
  return { ...archive, guides: [snapshot, ...archive.guides] };
}

export function openGuideAsDraft(guide, pack) {
  const available = new Set(guideSources(pack).map(source => source.key));
  const destinations = guide.cards.map(card => card.key);
  const keys = destinations.filter(key => available.has(key));
  const dropped = destinations.filter(key => !available.has(key));
  const languages = guide.languages.filter(lang => pack.languages.includes(lang));
  return { keys, dropped, languages: languages.length ? languages : [pack.primary] };
}
