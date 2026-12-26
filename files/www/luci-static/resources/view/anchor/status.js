'use strict';
'require view';
'require ui';
'require request';

const CGI = '/cgi-bin/anchor';

function fetchJSON(action, method, content) {
	return request.request(CGI + '?action=' + action, {
		method: method || 'GET',
		content: content,
		headers: content ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}
	}).then(r => r.json());
}

function b64encode(str) {
	return btoa(unescape(encodeURIComponent(str)));
}

function clear(el) {
	while (el.firstChild)
		el.removeChild(el.firstChild);
}

const CSS = [
	'.anc-card{background:rgba(128,128,128,.06);border:1px solid rgba(128,128,128,.18);border-radius:10px;padding:16px 18px;margin-bottom:14px}',
	'.anc-title{font-size:13px;font-weight:500;display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}',
	'.anc-muted{opacity:.65;font-size:12px}',
	'.anc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}',
	'.anc-cell{background:rgba(128,128,128,.05);border:1px solid rgba(128,128,128,.16);border-radius:8px;padding:9px 10px;min-width:0}',
	'.anc-cell.is-wait{border-style:dashed;opacity:.55}',
	'.anc-cell.is-miss{opacity:.78}',
	'.anc-dot{width:7px;height:7px;border-radius:50%;display:inline-block;flex:none}',
	'.anc-num{font-size:30px;font-weight:500;letter-spacing:-.5px;line-height:1.2}',
	'.anc-bar{height:8px;border-radius:999px;background:rgba(128,128,128,.18);overflow:hidden;display:flex;margin-bottom:14px}',
	'.anc-ta{width:100%;box-sizing:border-box;font-family:monospace;font-size:12px;line-height:1.7;padding:8px 10px;border-radius:8px;resize:vertical}',
	'.anc-log{background:rgba(128,128,128,.08);padding:10px 12px;border-radius:8px;font-family:monospace;font-size:12px;line-height:1.7;max-height:280px;overflow:auto;white-space:pre-wrap;margin:0}',
	'.anc-sep{border-top:1px solid rgba(128,128,128,.18);margin-top:12px;padding-top:10px}',
	'.anc-ellip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
].join('\n');

const STYLE = {
	cn:  { text: '国内段', color: 'var(--info)' },
	ok:  { text: '可达',   color: 'var(--success)' },
	keep:{ text: '沿用',   color: 'var(--warning)' },
	miss:{ text: '未可达', color: 'var(--danger)' },
	wait:{ text: '等待中', color: 'currentColor' }
};

function parseLog(log) {
	const re = /^\[(\d\d:\d\d:\d\d)\]\s+(OK|KEEP|MISS|DNSFAIL)\s+(\S+)(?:\s+->\s+(\S+)\s+\(([^,]+),\s*(\d+)\/\d+,\s*([\d.]+)s\))?/;
	const map = {};
	let firstTime = '', lastTime = '';
	for (const line of log || []) {
		const m = re.exec(line);
		if (!m)
			continue;
		if (!firstTime)
			firstTime = m[1];
		lastTime = m[1];
		let kind = 'miss';
		if (m[2] === 'OK')
			kind = (m[5] || '').trim() === 'CN' ? 'cn' : 'ok';
		else if (m[2] === 'KEEP')
			kind = 'keep';
		map[m[3]] = {
			kind: kind,
			ip: m[4] || '',
			time: m[1],
			hit: m[6] ? Number(m[6]) : 0,
			sec: m[7] ? Number(m[7]) : 0
		};
	}
	return { map: map, first: firstTime, last: lastTime };
}

function fmtDur(a, b) {
	if (!a || !b)
		return '';
	const toSec = t => {
		const p = t.split(':').map(Number);
		return p[0] * 3600 + p[1] * 60 + p[2];
	};
	const d = Math.max(0, Math.round(toSec(b) - toSec(a)));
	return d < 60 ? d + 's' : Math.floor(d / 60) + 'm ' + (d % 60) + 's';
}

function dot(color) {
	return E('i', { class: 'anc-dot', style: 'background:' + color });
}

function card(title, body, right) {
	return E('div', { class: 'anc-card' }, [
		E('div', { class: 'anc-title' }, [
			E('div', {}, title),
			right || ''
		]),
		body
	]);
}

return view.extend({
	load: function () {
		return Promise.all([fetchJSON('config'), fetchJSON('status')]);
	},

	render: function (data) {
		const cfg = data[0] || {};
		const st = data[1] || {};
		const self = this;
		this.pollTimer = null;
		this.cfgDomains = cfg.domains || [];

		this.domainsEl = E('textarea', {
			id: 'ch-domains',
			class: 'anc-ta',
			rows: 8,
			spellcheck: 'false'
		}, this.cfgDomains.join('\n'));

		const opts = [
			['6h', '每 6 小时'],
			['12h', '每 12 小时'],
			['daily', '每天 06:00'],
			['weekly', '每周'],
			['manual', '仅手动']
		];
		this.scheduleEl = E('select', { id: 'ch-schedule' },
			opts.map(o => E('option', { value: o[0] }, o[1])));
		this.scheduleEl.value = cfg.schedule || '6h';

		const saveBtn = E('button', {
			class: 'btn primary',
			click: function () { self.handleSave(); }
		}, '保存');

		const cfgBody = E('div', {}, [
			this.domainsEl,
			E('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-top:12px' }, [
				E('div', { style: 'display:flex;align-items:center;gap:10px' }, [
					E('span', { class: 'anc-muted' }, '运行周期'),
					this.scheduleEl
				]),
				saveBtn
			])
		]);

		this.summaryEl = E('div', {});
		this.gridEl = E('div', { class: 'anc-grid' });
		this.logEl = E('pre', { class: 'anc-log' });
		this.logCountEl = E('span', { class: 'anc-muted' });
		const details = E('details', { class: 'anc-sep' }, [
			E('summary', { class: 'anc-muted', style: 'cursor:pointer' }, this.logCountEl),
			this.logEl
		]);

		this.statusEl = E('span', { class: 'anc-muted' }, '');
		this.runBtn = E('button', {
			class: 'btn primary',
			click: function () { self.handleRun(); }
		}, '立即运行');

		const body = E('div', { class: 'cbi-map anc-wrap' }, [
			E('style', {}, CSS),
			E('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:16px' }, [
				E('h2', { style: 'margin:0;font-size:15px;font-weight:500' }, 'Anchor 锚定'),
				E('div', { style: 'display:flex;align-items:center;gap:10px' }, [this.statusEl, this.runBtn])
			]),
			card('运行状态', E('div', {}, [this.summaryEl, this.gridEl, details])),
			card('配置', cfgBody)
		]);

		this.updateStatus(st);
		if (st.state === 'running')
			this.startPoll();

		return body;
	},

	updateStatus: function (st) {
		const log = st.log || [];
		const parsed = parseLog(log);
		const domains = this.cfgDomains.length ? this.cfgDomains : Object.keys(parsed.map);
		const total = Math.max(st.total || 0, domains.length);
		let cn = 0, ok = 0, keep = 0, miss = 0;

		clear(this.gridEl);
		for (const d of domains) {
			const r = parsed.map[d] || { kind: 'wait', ip: '' };
			const s = STYLE[r.kind];
			if (r.kind === 'cn') cn++;
			else if (r.kind === 'ok') ok++;
			else if (r.kind === 'keep') keep++;
			else if (r.kind === 'miss') miss++;
			const cls = 'anc-cell' + (r.kind === 'wait' ? ' is-wait' : r.kind === 'miss' ? ' is-miss' : '');
			this.gridEl.appendChild(E('div', {
				class: cls,
				title: d + (r.ip ? ' -> ' + r.ip : '')
			}, [
				E('div', { style: 'display:flex;align-items:center;gap:6px;font-size:11px;margin-bottom:5px;color:' + (r.kind === 'wait' ? 'inherit' : s.color) }, [
					dot(s.color), s.text
				]),
				E('div', { class: 'anc-ellip', title: d, style: 'font-size:12px' }, d),
				E('div', { class: 'anc-muted anc-ellip', style: 'font-family:monospace;font-size:11px' },
					r.ip || (r.kind === 'wait' ? '等待中' : '无可达 IP'))
			]));
		}

		const good = cn + ok + keep;
		const pct = v => total ? (v * 100 / total) : 0;
		clear(this.summaryEl);
		this.summaryEl.appendChild(E('div', {
			style: 'display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:12px'
		}, [
			E('div', { style: 'display:flex;align-items:baseline;gap:8px' }, [
				E('span', { class: 'anc-num' }, String(good)),
				E('span', { class: 'anc-muted', style: 'font-size:14px' }, '/ ' + total + ' 可达')
			]),
			E('span', { class: 'anc-muted' },
				(parsed.last ? parsed.last + (st.state === 'done' ? ' 完成' : ' 更新') : '尚未运行') +
				(parsed.first && parsed.last && st.state === 'done' ? ' · 耗时 ' + fmtDur(parsed.first, parsed.last) : ''))
		]));
		this.summaryEl.appendChild(E('div', { class: 'anc-bar' }, [
			E('div', { style: 'width:' + pct(cn) + '%;background:var(--info)' }),
			E('div', { style: 'width:' + pct(ok + keep) + '%;background:var(--success)' }),
			E('div', { style: 'width:' + pct(miss) + '%;background:var(--danger);opacity:.6' })
		]));
		this.summaryEl.appendChild(E('div', {
			style: 'display:flex;gap:16px;flex-wrap:wrap;align-items:center'
		}, [
			E('span', { class: 'anc-muted', style: 'display:flex;align-items:center;gap:6px' }, [dot(STYLE.cn.color), '国内段 ' + cn]),
			E('span', { class: 'anc-muted', style: 'display:flex;align-items:center;gap:6px' }, [dot(STYLE.ok.color), '其它可达 ' + (ok + keep)]),
			E('span', { class: 'anc-muted', style: 'display:flex;align-items:center;gap:6px' }, [dot(STYLE.miss.color), '未可达 ' + miss])
		]));

		this.logEl.textContent = log.join('\n');
		this.logEl.scrollTop = this.logEl.scrollHeight;
		this.logCountEl.textContent = '原始日志（' + log.length + ' 条）';

		if (st.state === 'running') {
			this.statusEl.textContent = '运行中 ' + (st.done || 0) + '/' + (st.total || total);
			this.runBtn.disabled = true;
		} else if (st.state === 'done') {
			this.statusEl.textContent = '上次完成 ' + (st.ok || 0) + '/' + (st.total || total);
			this.runBtn.disabled = false;
		} else {
			this.statusEl.textContent = '尚未运行';
			this.runBtn.disabled = false;
		}
		if (st.state !== 'running')
			this.stopPoll();
	},

	startPoll: function () {
		if (this.pollTimer)
			return;
		const self = this;
		this.pollTimer = setInterval(function () {
			fetchJSON('status')
				.then(function (st) { self.updateStatus(st); })
				.catch(function () { self.stopPoll(); });
		}, 1000);
	},

	stopPoll: function () {
		if (this.pollTimer) {
			clearInterval(this.pollTimer);
			this.pollTimer = null;
		}
	},

	handleRun: function () {
		const self = this;
		fetchJSON('run')
			.then(function () {
				self.statusEl.textContent = '运行中...';
				self.runBtn.disabled = true;
				self.startPoll();
			})
			.catch(function (e) {
				ui.addNotification(null, E('p', {}, '启动失败：' + e));
				self.runBtn.disabled = false;
			});
	},

	handleSave: function () {
		const self = this;
		const text = this.domainsEl.value || '';
		const lines = text.split('\n').map(s => s.trim()).filter(s => s.length > 0);
		if (!lines.length) {
			ui.addNotification(null, E('p', {}, '域名列表不能为空'));
			return;
		}
		const body = 'schedule=' + encodeURIComponent(this.scheduleEl.value) +
			'&domains=' + encodeURIComponent(b64encode(lines.join('\n')));
		fetchJSON('save', 'POST', body)
			.then(function (r) {
				if (r && r.saved) {
					self.cfgDomains = lines;
					ui.addNotification(null, E('p', {}, '已保存，周期：' + r.schedule));
				} else
					ui.addNotification(null, E('p', {}, '保存失败'));
			})
			.catch(function (e) {
				ui.addNotification(null, E('p', {}, '保存失败：' + e));
			});
	}
});
