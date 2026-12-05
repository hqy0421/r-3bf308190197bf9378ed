import assert from "node:assert/strict";
import test from "node:test";
import { builtinPacks } from "../src/catalog/pack.mjs";
import { DraftEditor } from "../src/catalog/editor.mjs";
import { applyTranslation, createTranslation, emptyTranslationDesk, glossaryMatches, locateTranslation, markReviewed,
  saveGlossaryTerm } from "../src/catalog/translation.mjs";
import { archiveGuide, composeGuide, openGuideAsDraft, paginateGuide, readGuideArchive } from "../src/site/guide.mjs";
import { compareSurveyPoint, importSurveyRegister, recordSurvey, surveyCsv, surveyTrack } from "../src/survey/register.mjs";
import { auditionPlan, auditionTrack, auditionWave, describeAudition } from "../src/walk/audition.mjs";
import { addNotebookEntry, createNotebook, cueSource, emptyShelf, filterNotebook, importNotebookCopy, planStop,
  replaceNotebook } from "../src/walk/notebook.mjs";
import { Session } from "../src/walk/session.mjs";

const newPack = () => structuredClone(builtinPacks.get("tidal-pier"));

test("survey imports reject the wrong exhibit and retain historical geometry when a new fence moves", () => {
  const pack = newPack();
  const points = [{ x: 28, y: 32 }, { x: 32, y: 32 }, { x: 32, y: 34 }];
  const empty = { schema: 1, exhibitId: pack.id, surveys: [] };
  const stored = recordSurvey(empty, pack, { id: "field", title: "+archive", note: "", points });
  pack.stops[0].center.x = 31;
  pack.revision = 2;
  const row = stored.surveys[0];
  const waterline = compareSurveyPoint(row, pack, 0).find(stop => stop.id === "waterline");
  assert.deepEqual([waterline.before, waterline.after], [-5, -2]);
  const track = surveyTrack(row.geometry, points);
  assert.equal(track.length, 6);
  assert.deepEqual(track.spans.map(span => span.heading), [90, 180]);
  assert.match(surveyCsv(row), /"'\+archive"/);
  const raw = JSON.stringify(stored);
  assert.equal(importSurveyRegister(stored, raw, () => assert.fail()).duplicate, 1);
  assert.equal(importSurveyRegister(empty, raw, () => assert.fail()).count, 1);
  assert.throws(() => importSurveyRegister({ ...empty, exhibitId: "glasshouse" }, raw, () => assert.fail()), /另一场馆/);
});

test("visitor notebook retains plan and actual cue separately and imports a copy", () => {
  const pack = newPack();
  const session = new Session(pack, { makeId: () => "visit-1" });
  session.start("front");
  session.move({ x: 28, y: 32, accuracy: 0 });
  let shelf = createNotebook(emptyShelf(pack.id), "book-1", "星期六");
  let [book] = shelf.books;
  book = addNotebookEntry(book, "first", planStop(pack, "waterline"), "模型旁");
  book = addNotebookEntry(book, "second", cueSource(session, 2), "第一次听");
  assert.throws(() => addNotebookEntry(book, "third", cueSource(session, 2)), /已在/);
  assert.equal(filterNotebook(book, "cue", "第一次", true)[0].id, "second");
  shelf = replaceNotebook(shelf, book);
  shelf = importNotebookCopy(shelf, JSON.stringify(book), "book-2");
  assert.deepEqual(shelf.books.map(item => item.id), ["book-1", "book-2"]);
  session.start("front");
  assert.equal(shelf.books[0].entries[1].runId, "visit-1");
  assert.equal(session.journal.select("cue").length, 0);
});

test("approved translation writes to draft and rejects a stale source instead of masking it", () => {
  const pack = newPack();
  const editor = new DraftEditor(pack);
  let desk = createTranslation(emptyTranslationDesk(pack.id), editor.draft, {
    id: "tr-1", language: "en", stopId: "specimen", suggestion: { caption: "Three layers of tidal mud.", duration: 20 },
    note: "Check wording",
  });
  desk = saveGlossaryTerm(desk, { id: "term-1", language: "en", original: "潮泥", translated: "tidal mud", note: "" });
  const job = desk.jobs[0];
  assert.equal(glossaryMatches(desk.terms, "en", job.source.caption, job.suggestion.caption)[0].present, true);
  assert.throws(() => applyTranslation(desk, job.id, editor), /先校读/);
  desk = markReviewed(desk, job.id);
  const stale = new DraftEditor(pack);
  stale.draft.stops.at(-1).tracks["zh-CN"].caption = "Changed";
  assert.equal(locateTranslation(stale.draft, job).sourceChanged, true);
  assert.throws(() => applyTranslation(desk, job.id, stale), /已有变更/);
  desk = applyTranslation(desk, job.id, editor);
  assert.equal(editor.draft.stops.at(-1).tracks.en.caption, job.suggestion.caption);
  assert.equal(pack.stops.at(-1).tracks.en, undefined);
  assert.equal(desk.jobs[0].status, "applied");
});

test("printable guide respects language fallback and archives a previously selected source", () => {
  const pack = newPack();
  const guide = composeGuide(pack, {
    title: "Hall leaflet", notice: "Please walk.", pageSize: "two", languages: ["en", "zh-CN"], allowFallback: true,
    keys: ["stop/specimen", "entry/front", "place/east"],
  });
  assert.deepEqual(paginateGuide(guide).map(page => page.length), [2, 1]);
  assert.equal(guide.cards[0].tracks[0].actual, "zh-CN");
  const archive = archiveGuide({ schema: 1, exhibitId: pack.id, guides: [] }, guide, "saved");
  pack.stops.pop();
  pack.revision = 2;
  const stored = readGuideArchive(JSON.parse(JSON.stringify(archive)), pack.id).guides[0];
  assert.deepEqual(openGuideAsDraft(stored, pack).dropped, ["stop/specimen"]);
  assert.equal(stored.revision, 1);
});

test("audition produces mono PCM with real clip bounds and a silent gap", () => {
  const pack = newPack();
  const first = auditionTrack(pack, { stopId: "waterline", language: "en" });
  const second = auditionTrack(pack, { stopId: "specimen", language: "en" });
  const plan = auditionPlan(first, second, { first: { start: 0, length: 1 }, second: { start: 15.5, length: 3 },
    gap: 0.5, gain: 0.16 });
  assert.equal(second.actual, "zh-CN");
  assert.equal(describeAudition(plan).audio.duration, 2);
  const bytes = auditionWave(plan);
  const view = new DataView(bytes.buffer);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), "RIFF");
  assert.equal(view.getUint32(40, true), plan.frames * 2);
  assert(bytes.slice(50, 150).some(value => value !== 0));
  assert(bytes.slice(44 + 2 * 23000, 44 + 2 * 24000).every(value => value === 0));
});
