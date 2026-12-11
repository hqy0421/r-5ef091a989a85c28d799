import { findSentence, readEdition } from '../edition/catalog.mjs';
import { checkCapture, checkDelivery, checkRead } from '../experiments/budgets.mjs';

function packCapture(frame, options, selection, notes, bookmark, plate) {
  if (!frame) return null;
  const text = findSentence(options.edition, selection);
  if (!text) return null;
  return {
    at: frame.at,
    edition: options.edition,
    measure: options.measure,
    sentence: selection,
    section: text.section,
    text: text.text,
    frames: frame.frames,
    area: frame.area,
    geometry: frame.geometry,
    viewport: frame.viewport,
    plate,
    notes,
    bookmark,
  };
}

export function buildCapture({ frame, options, selection, notes, bookmark, plate }) {
  return packCapture(frame, options, selection, notes, bookmark, plate);
}

function journeyWithin(journey, run) {
  if (!journey || !Number.isFinite(journey.departedAt) || !Number.isFinite(journey.arrivedAt)) return null;
  const end = run.endedAt ?? journey.arrivedAt;
  return journey.departedAt >= run.startedAt && journey.arrivedAt <= end ? journey : null;
}

export function createRecord({ run, cost, journey, options, now }) {
  const proof = run.capture;
  const read = checkRead(run, now);
  const transfer = checkDelivery(cost);
  const frame = checkCapture(proof);
  return {
    version: 1,
    id: run.id,
    title: run.name,
    edition: options.edition,
    imprint: readEdition(options.edition).label,
    time: [run.startedAt, run.endedAt],
    condition: run.condition,
    events: run.events,
    proof,
    costs: cost,
    journey: journeyWithin(journey, run),
    checks: { read, transfer, frame },
  };
}

function shapeValid(record) {
  return record && record.version === 1
    && typeof record.id === 'string'
    && typeof record.title === 'string'
    && Array.isArray(record.time) && record.time.length === 2
    && record.time.every(Number.isFinite)
    && record.time[0] <= record.time[1]
    && Array.isArray(record.events)
    && record.events.length > 0
    && record.costs && Array.isArray(record.costs.entries);
}

const journeyTolerance = 4000;

function timed(row) {
  return row && Number.isFinite(row.absolute) ? row.absolute : null;
}

function mergeGaps(gaps) {
  const sorted = gaps
    .filter(gap => Number.isFinite(gap.from) && Number.isFinite(gap.to) && gap.to >= gap.from)
    .sort((a, b) => a.from - b.from);
  const merged = [];
  for (const gap of sorted) {
    const last = merged.at(-1);
    if (last && gap.from <= last.to) {
      last.to = Math.max(last.to, gap.to);
      if (!last.label.includes(gap.label)) last.label += '、' + gap.label;
    } else {
      merged.push({ ...gap });
    }
  }
  return merged;
}

export function checkPhases(record) {
  const [start, end] = record.time;
  const events = record.events.filter(row => row && typeof row.kind === 'string');
  if (!events.length) {
    return { pass: false, gaps: [{ from: start, to: end, label: '整轮事件流水' }] };
  }
  const gaps = [];
  if (events[0].kind !== 'run-start') {
    gaps.push({ from: start, to: timed(events[0]) ?? end, label: '开始阶段' });
  }
  if (events.at(-1).kind !== 'run-finish') {
    gaps.push({ from: timed(events.at(-1)) ?? start, to: end, label: '封存阶段' });
  }
  for (let i = 0; i < events.length - 1; i++) {
    const before = events[i];
    const after = events[i + 1];
    if (!before.documentKey || !after.documentKey || before.documentKey === after.documentKey) continue;
    let head = i;
    while (head > 0 && events[head - 1].documentKey === before.documentKey) head--;
    let tail = i + 1;
    while (tail < events.length - 1 && events[tail + 1].documentKey === after.documentKey) tail++;
    const departing = events.slice(head, i + 1);
    const arriving = events.slice(i + 1, tail + 1);
    if (!departing.some(row => row.kind === 'pagehide') || !arriving.some(row => row.kind === 'pageshow')) {
      gaps.push({
        from: timed(departing.at(-1)) ?? start,
        to: timed(arriving[0]) ?? end,
        label: '离开阶段',
      });
    }
    i = tail;
  }
  const journey = record.journey;
  if (journey && Number.isFinite(journey.departedAt) && Number.isFinite(journey.arrivedAt)
    && journey.arrivedAt >= start && journey.departedAt <= end) {
    const near = (row, at) => {
      const at_ms = timed(row);
      return at_ms !== null && Math.abs(at_ms - at) <= journeyTolerance;
    };
    const hid = events.some(row => row.kind === 'pagehide' && near(row, journey.departedAt));
    const shown = events.some(row => row.kind === 'pageshow' && near(row, journey.arrivedAt));
    if (!hid || !shown) {
      gaps.push({
        from: Math.max(start, journey.departedAt),
        to: Math.min(end, journey.arrivedAt),
        label: (journey.destination ?? '参考资料') + '往返',
      });
    }
  }
  const merged = mergeGaps(gaps);
  return { pass: merged.length === 0, gaps: merged };
}

export function assessRecord(record) {
  if (!shapeValid(record)) {
    return { pass: false, title: '无法复核此记录', checks: [], gaps: [] };
  }
  const frame = checkCapture(record.proof);
  const phases = checkPhases(record);
  const checks = [
    { title: '记录跨度', pass: record.time[1] > record.time[0] },
    { title: '正文取样', pass: frame.pass },
    { title: '浏览器流水', pass: record.events.some(row => row && typeof row.kind === 'string') },
    { title: '阶段凭证', pass: phases.pass },
  ];
  const pass = checks.every(check => check.pass);
  const title = pass ? '可交接' : phases.gaps.length ? '缺时段，留作过程记录' : '留作过程记录';
  return { pass, title, checks, gaps: phases.gaps };
}

export function elapsedFor(record) {
  if (!record?.time) return 0;
  return Math.max(0, record.time[1] - record.time[0]);
}

export function parseRecord(input) {
  try {
    const record = JSON.parse(input);
    if (!shapeValid(record)) return { error: '此文件缺少核样记录所需的字段。' };
    return { record };
  } catch {
    return { error: '此文件不是有效的交接 JSON。' };
  }
}
