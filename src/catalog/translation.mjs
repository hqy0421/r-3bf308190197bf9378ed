import { boundedText, distinctBy, whole } from "../workbench/storage.mjs";

const maxJobs = 180;
const maxTerms = 80;
const jobStatus = ["draft", "reviewed", "applied"];

function language(value) {
  if (typeof value !== "string" || !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(value)) throw new Error("语言编号无效。");
  return value;
}

function track(raw, optional = false) {
  if (optional && raw === null) return null;
  if (!raw || !Number.isFinite(raw.duration) || raw.duration < 1 || raw.duration > 240) {
    throw new Error("语稿时长应为 1 到 240 秒。");
  }
  return { caption: boundedText(raw.caption, "语稿", 500), duration: raw.duration };
}

function readJob(job) {
  if (!job || !jobStatus.includes(job.status)) throw new Error("校读记录状态无法识别。");
  return {
    id: boundedText(job.id, "校读记录编号", 100),
    stopId: boundedText(job.stopId, "讲解点", 64),
    stopTitle: boundedText(job.stopTitle, "讲解标题", 500),
    language: language(job.language),
    baseRevision: whole(job.baseRevision, "底本版本", 1, Number.MAX_SAFE_INTEGER),
    sourceLanguage: language(job.sourceLanguage),
    source: track(job.source),
    target: track(job.target, true),
    suggestion: track(job.suggestion),
    note: boundedText(job.note, "校读说明", 600, { optional: true }),
    status: job.status,
  };
}

function readTerm(term) {
  if (!term) throw new Error("术语为空。");
  return {
    id: boundedText(term.id, "术语编号", 100),
    language: language(term.language),
    original: boundedText(term.original, "原文术语", 80),
    translated: boundedText(term.translated, "译文用语", 100),
    note: boundedText(term.note, "用语说明", 180, { optional: true }),
  };
}

export function emptyTranslationDesk(exhibitId) {
  return { schema: 1, exhibitId, jobs: [], terms: [] };
}

export function readTranslationDesk(raw, exhibitId) {
  if (raw?.schema !== 1 || raw.exhibitId !== exhibitId) throw new Error("校读记录属于另一场馆。");
  const jobs = distinctBy(raw.jobs, job => job?.id, maxJobs, "校读记录过多或编号重复。").map(readJob);
  const terms = distinctBy(raw.terms, term => term?.id, maxTerms, "术语过多或编号重复。").map(readTerm);
  return { schema: 1, exhibitId, jobs, terms };
}

export function translationRows(pack, lang) {
  if (lang === pack.primary || !pack.languages.includes(lang)) return [];
  return pack.stops.map(stop => ({
    id: stop.id,
    title: stop.title,
    leg: pack.legs.find(leg => leg.id === stop.legId).title,
    source: track(stop.tracks[pack.primary]),
    target: track(stop.tracks[lang] ?? null, true),
  }));
}

function same(left, right) {
  if (left === right) return true;
  return !!left && !!right && left.caption === right.caption && left.duration === right.duration;
}

export function locateTranslation(pack, job) {
  const row = translationRows(pack, job.language).find(item => item.id === job.stopId);
  if (!row || pack.primary !== job.sourceLanguage) return { kind: "missing", row: null };
  const sourceChanged = !same(row.source, job.source);
  const targetChanged = !same(row.target, job.target);
  if (sourceChanged || targetChanged) return { kind: "changed", row, sourceChanged, targetChanged };
  return { kind: "current", row, sourceChanged, targetChanged };
}

function writeJob(desk, job) {
  if (desk.jobs.some(item => item.id === job.id)) {
    return { ...desk, jobs: desk.jobs.map(item => item.id === job.id ? job : item) };
  }
  if (desk.jobs.length >= maxJobs) throw new Error("校读台已满，移除不再需要的记录后再新建。");
  return { ...desk, jobs: [job, ...desk.jobs] };
}

export function createTranslation(desk, pack, settings) {
  if (pack.id !== desk.exhibitId) throw new Error("校读台与当前稿件不属于同一场馆。");
  const row = translationRows(pack, settings.language).find(item => item.id === settings.stopId);
  if (!row) throw new Error("请选择该场馆的非主语言讲解点。");
  if (desk.jobs.some(job => job.id === settings.id)) throw new Error("校读编号已存在。");
  return writeJob(desk, readJob({
    ...settings,
    stopTitle: row.title,
    baseRevision: pack.revision,
    sourceLanguage: pack.primary,
    source: row.source,
    target: row.target,
    status: "draft",
  }));
}

export function reviseTranslation(desk, id, suggestion, note) {
  const job = desk.jobs.find(item => item.id === id);
  if (!job || job.status === "applied") throw new Error("这条校读记录无法继续编辑。");
  return writeJob(desk, readJob({ ...job, suggestion, note, status: "draft" }));
}

export function markReviewed(desk, id) {
  const job = desk.jobs.find(item => item.id === id);
  if (job?.status !== "draft") throw new Error("只有待校读的稿件可以标记已校读。");
  return writeJob(desk, { ...job, status: "reviewed" });
}

export function applyTranslation(desk, jobId, editor) {
  const job = desk.jobs.find(item => item.id === jobId);
  if (job?.status !== "reviewed") throw new Error("请先校读并确认这条译稿。");
  const location = locateTranslation(editor.draft, job);
  if (location.kind !== "current") throw new Error("当前草稿已有变更，请依据新稿另开校读记录。");
  const stop = editor.draft.stops.find(item => item.id === job.stopId);
  editor.editStop(stop.id, {
    ...stop.center,
    radius: stop.radius,
    language: job.language,
    ...job.suggestion,
  });
  return writeJob(desk, { ...job, status: "applied" });
}

export function saveGlossaryTerm(desk, settings) {
  const term = readTerm(settings);
  const other = desk.terms.find(item => item.id !== term.id && item.language === term.language &&
    item.original.toLocaleLowerCase() === term.original.toLocaleLowerCase());
  if (other) throw new Error("这项原文在该语言中已有用语，可编辑原条目。");
  if (desk.terms.some(item => item.id === term.id)) {
    return { ...desk, terms: desk.terms.map(item => item.id === term.id ? term : item) };
  }
  if (desk.terms.length >= maxTerms) throw new Error("已达到术语条数上限。");
  return { ...desk, terms: [...desk.terms, term] };
}

export function glossaryMatches(terms, lang, source, target) {
  const haystack = source.toLocaleLowerCase();
  const translation = target.toLocaleLowerCase();
  return terms
    .filter(term => term.language === lang && haystack.includes(term.original.toLocaleLowerCase()))
    .map(term => ({ ...term, present: translation.includes(term.translated.toLocaleLowerCase()) }));
}
