const runCapacity = 36;

function rowLabel(kind) {
  const known = {
    document: '文档启动',
    visibilitychange: '标签显隐',
    pagehide: '页面离开',
    pageshow: '页面显示',
    popstate: '历史条目变更',
    'leave-intent': '打开本地资料',
    'journey-return': '资料往返',
    'plate-request': '申请图版',
    'plate-ready': '图版解码完成',
    'plate-error': '图版读取失败',
    'layout-shift': '版面位移',
    resource: '浏览器资源记录',
    'steady-frame': '稳定画面',
    'select-text': '选择正文',
    'mark-place': '记下位置',
    'return-place': '回到书签',
    'capture-frame': '取样',
    'ruler-shown': '打开校准尺',
    'ruler-closed': '关闭校准尺',
    'run-start': '开始实验',
    'run-finish': '封存实验',
    'change-settings': '改样张条件',
    'save-note': '登记批注',
  };
  return known[kind] || kind;
}

export class Runs {
  #active = null;
  #journal = [];
  #next = 0;
  #persist = null;

  set onChange(handler) {
    this.#persist = handler;
  }

  #changed() {
    this.#persist?.(this.#active);
  }

  get journal() {
    return this.#journal.slice();
  }

  get active() {
    return this.#active;
  }

  begin(condition, now, label) {
    if (this.#active) return null;
    this.#active = {
      id: crypto.randomUUID(),
      name: label,
      startedAt: now,
      endedAt: null,
      condition: { ...condition },
      events: [],
      resourceStart: performance.now(),
      capture: null,
    };
    this.#changed();
    return this.#active;
  }

  restore(state) {
    if (!state || typeof state.id !== 'string' || typeof state.name !== 'string'
      || !Number.isFinite(state.startedAt) || state.endedAt !== null
      || !state.condition || typeof state.condition !== 'object'
      || !Array.isArray(state.events)) return false;
    this.#active = {
      id: state.id,
      name: state.name,
      startedAt: state.startedAt,
      endedAt: null,
      condition: { ...state.condition },
      events: state.events.filter(row => row && typeof row.kind === 'string'),
      // 原文档的性能时刻随文档销毁，资源计量从当前文档起点重新算起。
      resourceStart: 0,
      capture: state.capture && typeof state.capture === 'object' ? state.capture : null,
    };
    this.#next = Math.max(this.#next, 0, ...this.#active.events.map(row => row.seq ?? 0));
    return true;
  }

  append(raw) {
    const row = {
      ...raw,
      seq: ++this.#next,
      label: rowLabel(raw.kind),
    };
    this.#journal.push(row);
    if (this.#journal.length > runCapacity) this.#journal.shift();
    if (this.#active) {
      this.#active.events.push(row);
      if (this.#active.events.length > runCapacity) this.#active.events.shift();
    }
    this.#changed();
    return row;
  }

  capture(sample) {
    if (!this.#active) return false;
    this.#active.capture = sample;
    this.#changed();
    return true;
  }

  seal(now) {
    if (!this.#active) return null;
    const result = { ...this.#active, endedAt: now };
    this.#active = null;
    this.#changed();
    return result;
  }
}

export function describeEvent(row) {
  const details = row.detail;
  switch (row.kind) {
    case 'visibilitychange':
      return details.previous + ' → ' + row.state;
    case 'pagehide':
    case 'pageshow':
      return (details.persisted ? '保留' : '新建或离开') + (details.navigation ? ' · ' + details.navigation : '');
    case 'document':
      return details.navigation + ' · ' + details.viewport.join(' × ');
    case 'leave-intent':
      return details.destination;
    case 'journey-return':
      return details.destination + (details.restored ? ' · 原文档' : ' · 重建文档');
    case 'plate-request':
    case 'plate-ready':
    case 'plate-error':
      return details.plate + ' · ' + details.profile;
    case 'resource':
      return details.path + ' · ' + details.ms + ' ms';
    case 'layout-shift':
      return details.value.toFixed(4) + (details.input ? ' · 紧随输入' : '');
    case 'steady-frame':
    case 'capture-frame':
      return details.sentence + ' · ' + Math.round(details.area * 100) + '%';
    case 'select-text':
    case 'save-note':
      return details.sentence;
    case 'mark-place':
    case 'return-place':
      return details.name + ' · ' + details.position.y + ' px';
    case 'change-settings':
      return details.edition + ' / ' + details.measure + ' / ' + details.profile;
    default:
      return '';
  }
}
