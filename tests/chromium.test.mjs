import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startServer } from '../server/http.mjs';
import { launch } from './cdp.mjs';

test('run a sample, load distinct optional chunks, traverse a local entry and review its saved proof', { timeout: 35000 }, async () => {
  const server = await startServer({ port: 0 });
  let browser;
  try {
    browser = await launch();
    const session = await browser.context();
    const page = await session.page();
    await page.go(server.origin);
    await page.ready();
    assert.equal(await page.text('h1'), '排版往返实验台');
    assert.deepEqual(await page.js('performance.getEntriesByType("resource").filter(e=>e.name.includes("/chunks/")).map(e=>e.name)'), []);
    await page.click('#begin-run');
    await page.click('#toggle-ruler');
    await page.wait('document.querySelector(".ruler")?.dataset.measuredWidth', 'calibrated ruler');
    await page.click('#load-plate');
    await page.wait('document.querySelector("#plate-holder img")?.naturalWidth === 920', 'decoded plate');
    await page.wait('performance.getEntriesByType("resource").filter(e=>e.name.includes("/chunks/")).length === 2');
    await page.click('[data-jump="sounding"]');
    await page.click('#mark-place');
    await page.click('[data-jump="register"]');
    await page.click('#return-place');
    await page.wait('document.querySelector("#frame-status").textContent.includes("100%")', 'settled selected sentence');
    await page.click('#capture-frame');
    assert.match(await page.text('#desk-message'), /已保存取样/);
    await page.click('#finish-run');

    const original = await page.js('JSON.parse(localStorage.getItem("tlp:records")).at(-1)');
    assert.equal(original.proof.sentence, 'drift');
    assert.equal(original.proof.plate.plate, 'fog');

    await page.click('a[href="/archive"]');
    await page.wait('location.pathname === "/archive" && document.querySelector("#return-reader")', 'local detour');
    await page.click('#return-reader');
    await page.ready();
    await page.wait('document.querySelector("#return-banner").textContent.includes("资料室")', 'native pageshow captured return');
    const events = await page.js('Array.from(document.querySelectorAll("#timeline-list details pre"), pre => JSON.parse(pre.textContent))');
    assert.ok(events.some(event => event.kind === 'pageshow' && event.trusted && typeof event.detail.persisted === 'boolean'));

    const other = await session.page();
    await other.go(server.origin + '/review?record=' + original.id);
    await other.wait('document.querySelector("#review-output")?.dataset.recordId');
    assert.equal(await other.text('#review-verdict'), '可交接');
    assert.match(browser.version.product, /(Chrome|Edge)\//);
    await session.close();
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('resume the interrupted round on the rebuilt reader and hand over its credentialed record', { timeout: 35000 }, async () => {
  const server = await startServer({ port: 0 });
  let browser;
  try {
    browser = await launch({ bfcache: false });
    const session = await browser.context();
    const page = await session.page();
    await page.go(server.origin);
    await page.ready();
    await page.click('#begin-run');
    await page.click('[data-jump="sounding"]');
    await page.wait('document.querySelector("#frame-status").textContent.includes("100%")', 'settled selected sentence');
    await page.click('#capture-frame');
    assert.match(await page.text('#desk-message'), /已保存取样/);
    await page.click('a[href="/stock"]');
    await page.wait('location.pathname === "/stock" && document.querySelector("#return-reader")', 'paper specs detour');
    await page.click('#return-reader');
    await page.ready();
    await page.wait('document.querySelector("#return-banner").textContent.includes("重建读页")', 'rebuilt reader reported');
    assert.match(await page.text('#desk-message'), /已接回离开前的一轮/);
    assert.equal(await page.js('document.querySelector("#finish-run").disabled'), false);
    assert.equal(await page.js('document.querySelector("#begin-run").disabled'), true);
    assert.notEqual(await page.text('#clock'), '0.00 s');
    await page.click('#finish-run');
    assert.match(await page.text('#desk-message'), /已封存/);

    const record = await page.js('JSON.parse(localStorage.getItem("tlp:records")).at(-1)');
    assert.equal(record.proof.sentence, 'drift');
    const kinds = record.events.map(event => event.kind);
    for (const kind of ['capture-frame', 'leave-intent', 'pagehide', 'pageshow', 'journey-return', 'run-finish']) {
      assert.ok(kinds.includes(kind), 'record holds ' + kind);
    }
    assert.ok(kinds.indexOf('capture-frame') < kinds.indexOf('pagehide'), '原取样在离开之前');
    assert.ok(kinds.indexOf('pagehide') < kinds.indexOf('pageshow'), '离开阶段先于返回');
    assert.ok(kinds.indexOf('journey-return') < kinds.lastIndexOf('run-finish'), '回来后的事件在同一轮');
    assert.equal(record.journey.destination, '纸张规格');
    assert.equal(record.journey.restored, false);

    const review = await session.page();
    await review.go(server.origin + '/review?record=' + record.id);
    await review.wait('document.querySelector("#review-output")?.dataset.recordId');
    assert.equal(await review.text('#review-verdict'), '可交接');
    await session.close();
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('switch active Chromium tabs and collect the native hidden and visible states', { timeout: 35000 }, async () => {
  const server = await startServer({ port: 0 });
  let browser;
  try {
    browser = await launch();
    const session = await browser.context();
    const reader = await session.page();
    const other = await session.page();
    await reader.go(server.origin);
    await other.go(server.origin + '/reference');
    await reader.activate();
    await reader.ready();
    await reader.wait('document.visibilityState === "visible"');
    await reader.click('#begin-run');
    await other.activate();
    await reader.wait('document.visibilityState === "hidden"');
    await reader.activate();
    await reader.wait('document.visibilityState === "visible"');
    await reader.wait('document.querySelector("#visibility-count").textContent.includes("离开 1 次 · 回到 1 次")');
    const events = await reader.js('Array.from(document.querySelectorAll("#timeline-list details pre"), el=>JSON.parse(el.textContent))');
    assert.ok(events.some(row => row.kind === 'visibilitychange' && row.state === 'hidden' && row.trusted));
    assert.ok(events.some(row => row.kind === 'visibilitychange' && row.state === 'visible' && row.trusted));
    await session.close();
  } finally {
    await browser?.close();
    await server.close();
  }
});

