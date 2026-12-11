import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settings, findSentence, defaultSentence } from '../edition/catalog.mjs';
import { Notes } from '../edition/notes.mjs';
import { collectCosts, classifyBuild } from '../experiments/resources.mjs';
import { checkDelivery, checkCapture, checkRead } from '../experiments/budgets.mjs';
import { compareRecords } from '../evidence/compare.mjs';
import { assessRecord, createRecord, parseRecord } from '../evidence/bundle.mjs';
import { proofHtml } from '../evidence/paper.mjs';
import { ReaderStore } from '../recovery/storage.mjs';
import { Runs } from '../experiments/runs.mjs';
import { makePlate, plateType } from '../server/specimens.mjs';

test('catalog changes the sentence instance without changing its reading identifier', () => {
  assert.deepEqual(settings({ edition: 'absent', measure: 'narrow' }), {
    edition: 'morning', measure: 'narrow', profile: 'quick',
  });
  const original = findSentence('morning', 'mark');
  const revision = findSentence('revised', 'mark');
  assert.equal(original.section, 'sounding');
  assert.equal(defaultSentence('revised', original.section).id, 'drift');
  assert.notEqual(original.text, revision.text);
});

test('annotation insertion and resolution preserve its source quotation', () => {
  let saved;
  const book = new Notes(null, notes => { saved = structuredClone(notes); });
  const result = book.add({
    edition: 'revised', sentence: 'mark', kind: 'line', text: ' 调全宽 ', time: 1000,
  });
  assert.equal(saved[0].text, '调全宽');
  assert.equal(result.item.quoted, findSentence('revised', 'mark').text);
  assert.equal(book.forEdition('morning').length, 0);
  assert.equal(book.resolve(result.item.id, true), true);
  assert.equal(saved[0].resolved, true);
  assert.equal(book.add({ edition: 'revised', sentence: 'mark', kind: 'line', text: ' ' }).error, '请填写一条不超过 240 字的批注。');
});

test('separates transfer of the optional module from image transfer and checks delivery limits', () => {
  const rows = [
    { path: '/chunks/plate.mjs', asset: 'module', end: 101, transfer: 500, ms: 40 },
    { path: '/plates/fog.svg', asset: 'plate', end: 1701, transfer: 700, ms: 1600 },
    { path: '/plates/tide.svg', asset: 'plate', end: 30, transfer: 800, ms: 10 },
  ];
  const cost = collectCosts(rows, 100);
  assert.deepEqual([cost.entries.length, cost.moduleBytes, cost.plateBytes], [2, 500, 700]);
  assert.equal(checkDelivery(cost).pass, false);
  assert.deepEqual(classifyBuild({
    'chunks/plate.mjs': { loading: 'on demand', bytes: 480, gzip: 195 },
    'chunks/ruler.mjs': { loading: 'on demand', bytes: 300, gzip: 140 },
  }, rows).map(item => item.requested), [true, false]);
});

function sampleCapture() {
  return { area: 1, frames: 2, edition: 'morning', sentence: 'mark', section: 'sounding',
    text: '刻度 < 80', viewport: [650, 500], measure: 'wide', geometry: [0, 90, 500, 55], notes: [] };
}

function sampleRecord() {
  const run = {
    id: 'local-proof', name: '核样甲', startedAt: 3000, endedAt: 4000,
    condition: { edition: 'morning', measure: 'wide', profile: 'quick', viewport: [650, 500] },
    events: [
      { kind: 'run-start', absolute: 3000, documentKey: 'doc-a', seq: 1 },
      { kind: 'capture-frame', absolute: 3500, documentKey: 'doc-a', seq: 2 },
      { kind: 'run-finish', absolute: 4000, documentKey: 'doc-a', seq: 3 },
    ],
    capture: sampleCapture(),
  };
  return createRecord({ run, cost: collectCosts([], 0), options: { edition: 'morning' }, now: 4000 });
}

test('paper files preserve quotation text and review requires a usable sample', () => {
  const record = sampleRecord();
  assert.equal(assessRecord(record).pass, true);
  assert.match(proofHtml(record), /刻度 &lt; 80/);
  assert.equal(parseRecord(JSON.stringify(record)).record.id, 'local-proof');
  assert.equal(assessRecord({ ...record, proof: null }).pass, false);
  assert.equal(checkCapture({ area: 0.42, frames: 5 }).pass, false);
  assert.equal(checkRead({ startedAt: 0, events: [] }, 699).pass, false);
});

test('closed sample comparison associates conditions and geometry from each record', () => {
  const left = sampleRecord();
  const right = structuredClone(left);
  right.id = 'second';
  right.condition.measure = 'narrow';
  right.proof.geometry[1] = 115;
  right.time[1] += 100;
  const result = compareRecords(left, right);
  assert.deepEqual(result.different, ['版宽']);
  assert.equal(result.delta, 100);
  assert.equal(result.drift.offset, 25);
});

test('record retention and dedicated reader settings occupy distinct stores', () => {
  const make = () => {
    const contents = new Map();
    return { getItem: key => contents.get(key) ?? null, setItem: (key, val) => contents.set(key, val) };
  };
  const local = make();
  const one = new ReaderStore(make(), local);
  const two = new ReaderStore(make(), local);
  one.saveSession('settings', { edition: 'revised' });
  assert.equal(two.readSession('settings'), null);
  assert.equal(one.commit(sampleRecord()), true);
  assert.equal(two.latest().id, 'local-proof');
});

test('plate endpoints select only the three local test specimens', () => {
  assert.equal(plateType('/plates/dusk.svg'), 'dusk');
  assert.equal(plateType('/plates/future.svg'), null);
  assert.match(makePlate('dusk'), /viewBox="0 0 920 420"/);
  assert.notEqual(makePlate('dusk'), makePlate('tide'));
});

test('a suspended round resumes in a rebuilt document with its sample and events', () => {
  const first = new Runs();
  const begun = first.begin({ edition: 'morning' }, 1000, '阅校 1 · 晨刊初校');
  first.append({ kind: 'capture-frame', detail: {}, absolute: 1500, documentKey: 'doc-a' });
  first.capture({ sentence: 'drift', area: 1 });
  const saved = JSON.parse(JSON.stringify(first.active));
  const second = new Runs();
  assert.equal(second.restore(null), false);
  assert.equal(second.restore({ ...saved, endedAt: 8000 }), false);
  assert.equal(second.restore(saved), true);
  assert.equal(second.active.id, begun.id);
  assert.equal(second.active.capture.sentence, 'drift');
  assert.equal(second.active.resourceStart, 0);
  const row = second.append({ kind: 'pageshow', detail: {}, absolute: 9000, documentKey: 'doc-b' });
  assert.equal(row.seq, 2);
  const sealed = second.seal(9500);
  assert.deepEqual(sealed.events.map(event => event.kind), ['capture-frame', 'pageshow']);
  assert.equal(sealed.endedAt, 9500);
  assert.equal(second.active, null);
});

const awayJourney = { destination: '纸张规格', departedAt: 5000, arrivedAt: 7050, restored: false };

function journeyRecord(events, journey = awayJourney) {
  const run = {
    id: 'rebuilt-proof', name: '核样乙', startedAt: 3000, endedAt: 9000,
    condition: { edition: 'morning', measure: 'wide', profile: 'quick', viewport: [650, 500] },
    events,
    capture: sampleCapture(),
  };
  return createRecord({ run, cost: collectCosts([], 0), journey, options: { edition: 'morning' }, now: 9000 });
}

test('review accepts a round whose departure and return are both credentialed', () => {
  const record = journeyRecord([
    { kind: 'run-start', absolute: 3000, documentKey: 'doc-a', seq: 1 },
    { kind: 'capture-frame', absolute: 4000, documentKey: 'doc-a', seq: 2 },
    { kind: 'pagehide', absolute: 5000, documentKey: 'doc-a', seq: 3 },
    { kind: 'document', absolute: 7000, documentKey: 'doc-b', seq: 4 },
    { kind: 'pageshow', absolute: 7050, documentKey: 'doc-b', seq: 5 },
    { kind: 'journey-return', absolute: 7060, documentKey: 'doc-b', seq: 6 },
    { kind: 'run-finish', absolute: 9000, documentKey: 'doc-b', seq: 7 },
  ]);
  assert.equal(record.journey.destination, '纸张规格');
  const report = assessRecord(record);
  assert.equal(report.pass, true);
  assert.equal(report.title, '可交接');
  assert.deepEqual(report.gaps, []);
});

test('review names the missing period when the away phase lost its credentials', () => {
  const record = journeyRecord([
    { kind: 'run-start', absolute: 3000, documentKey: 'doc-a', seq: 1 },
    { kind: 'capture-frame', absolute: 4000, documentKey: 'doc-a', seq: 2 },
    { kind: 'document', absolute: 7000, documentKey: 'doc-b', seq: 3 },
    { kind: 'pageshow', absolute: 7050, documentKey: 'doc-b', seq: 4 },
    { kind: 'run-finish', absolute: 9000, documentKey: 'doc-b', seq: 5 },
  ]);
  const report = assessRecord(record);
  assert.equal(report.pass, false);
  assert.equal(report.title, '缺时段，留作过程记录');
  assert.equal(report.gaps.length, 1);
  assert.equal(report.gaps[0].from, 4000);
  assert.equal(report.gaps[0].to, 7050);
  assert.match(report.gaps[0].label, /离开阶段/);
  assert.match(report.gaps[0].label, /纸张规格往返/);
  assert.equal(report.checks.find(check => check.title === '记录跨度').pass, true);
  assert.equal(report.checks.find(check => check.title === '正文取样').pass, true);
  assert.equal(report.checks.find(check => check.title === '阶段凭证').pass, false);
});

test('review flags a round whose opening events never made it into the record', () => {
  const record = sampleRecord();
  record.events = record.events.slice(1);
  const report = assessRecord(record);
  assert.equal(report.pass, false);
  assert.deepEqual(report.gaps, [{ from: 3000, to: 3500, label: '开始阶段' }]);
});

test('records only keep journeys that fall inside the round', () => {
  const stale = { destination: '资料室', departedAt: 1000, arrivedAt: 2000, restored: false };
  const record = journeyRecord([
    { kind: 'run-start', absolute: 3000, documentKey: 'doc-a', seq: 1 },
    { kind: 'run-finish', absolute: 9000, documentKey: 'doc-a', seq: 2 },
  ], stale);
  assert.equal(record.journey, null);
  assert.equal(assessRecord(record).pass, true);
});

