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
	'.anc-soft{background:rgba(128,128,128,.05);border-radius:10px;padding:14px 18px}',
	'.anc-title{font-size:13px;font-weight:500;display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}',
	'.anc-muted{opacity:.65;font-size:12px}',
	'.anc-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:0 18px}',
	'.anc-row{border-bottom:1px solid rgba(128,128,128,.16);min-width:0}',
	'.anc-row summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;cursor:pointer}',
	'.anc-row summary::-webkit-details-marker{display:none}',
	'.anc-row.is-miss{opacity:.72}',
	'.anc-row.is-wait{opacity:.5}',
	'.anc-row-detail{padding:0 0 8px 14px;font-size:11px;opacity:.75;line-height:1.7;font-family:monospace}',
	'.anc-dot{width:7px;height:7px;border-radius:50%;display:inline-block;flex:none}',
	'.anc-num{font-size:26px;font-weight:500;letter-spacing:-.4px;line-height:1.2}',
	'.anc-badge{font-size:11px;padding:1px 7px;border-radius:999px;white-space:nowrap}',
	'.anc-ta{width:100%;box-sizing:border-box;font-family:monospace;font-size:12px;line-height:1.7;padding:8px 10px;border-radius:8px;resize:vertical}',
	'.anc-log{background:rgba(128,128,128,.08);padding:10px 12px;border-radius:8px;font-family:monospace;font-size:12px;line-height:1.7;max-height:280px;overflow:auto;white-space:pre-wrap;margin:0}',
	'.anc-sep{border-top:1px solid rgba(128,128,128,.18);margin-top:10px;padding-top:10px}',
	'.anc-ellip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
].join('\n');

const STYLE = {
	cn:  { text: '国内段', color: 'var(--info)',    bg: 'rgba(17,205,239,.12)' },
	ok:  { text: '可达',   color: 'var(--success)', bg: 'rgba(45,206,137,.12)' },
	keep:{ text: '沿用',   color: 'var(--warning)', bg: 'rgba(251,99,64,.12)' },
	miss:{ text: '未可达', color: 'var(--danger)',  bg: 'rgba(245,54,92,.12)' },
	wait:{ text: '等待中', color: 'currentColor',   bg: 'rgba(128,128,128,.12)' }
};

const SCHEDULE_TEXT = {
	'hourly': '每小时', '6h': '每 6 小时', '12h': '每 12 小时',
	'daily': '每天 06:00', 'weekly': '每周', 'manual': '仅手动'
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

function card(body) {
	return E('div', { class: 'anc-card' }, body);
}

function badge(text, color, bg, mono) {
	return E('span', {
		class: 'anc-badge',
		style: 'background:' + bg + ';color:' + color + (mono ? ';font-family:monospace' : '')
	}, text);
}

function anchorIcon() {
	const ns = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('width', '22');
	svg.setAttribute('height', '22');
	svg.setAttribute('viewBox', '0 0 24 24');
	const c = document.createElementNS(ns, 'circle');
	c.setAttribute('cx', '12'); c.setAttribute('cy', '12'); c.setAttribute('r', '9');
	c.setAttribute('fill', 'none'); c.setAttribute('stroke', 'var(--info)'); c.setAttribute('stroke-width', '1.5');
	const p = document.createElementNS(ns, 'path');
	p.setAttribute('d', 'M12 6v11M8.5 10.5h7M7.5 14.5c0 3 2 4.5 4.5 4.5s4.5-1.5 4.5-4.5');
	p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'var(--info)');
	p.setAttribute('stroke-width', '1.5'); p.setAttribute('stroke-linecap', 'round');
	svg.appendChild(c);
	svg.appendChild(p);
	return svg;
}

function donut(cn, ok, miss, total) {
	const ns = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('width', '72');
	svg.setAttribute('height', '72');
	svg.setAttribute('viewBox', '0 0 72 72');
	const mk = (tag, attrs) => {
		const el = document.createElementNS(ns, tag);
		for (const k in attrs)
			el.setAttribute(k, attrs[k]);
		return el;
	};
	svg.appendChild(mk('circle', { cx: 36, cy: 36, r: 28, fill: 'none', stroke: 'rgba(128,128,128,.18)', 'stroke-width': 6 }));
	const g = mk('g', { transform: 'rotate(-90 36 36)', fill: 'none', 'stroke-width': 6 });
	const C = 2 * Math.PI * 28;
	let acc = 0;
	[[cn, 'var(--info)'], [ok, 'var(--success)'], [miss, 'var(--danger)']].forEach(function (pair) {
		const len = total ? pair[0] * C / total : 0;
		if (len > 0)
			g.appendChild(mk('circle', {
				cx: 36, cy: 36, r: 28, stroke: pair[1],
				'stroke-dasharray': len.toFixed(2) + ' ' + C.toFixed(2),
				'stroke-dashoffset': (-acc).toFixed(2)
			}));
		acc += len;
	});
	svg.appendChild(g);
	const txt = mk('text', { x: 36, y: 40, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 500, fill: 'currentColor' });
	txt.textContent = (total ? Math.round((cn + ok) * 100 / total) : 0) + '%';
	svg.appendChild(txt);
	return svg;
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
		this.expanded = {};
		this.schedule = cfg.schedule || '6h';

		this.domainsEl = E('textarea', {
			id: 'ch-domains',
			class: 'anc-ta',
			rows: 4,
			spellcheck: 'false'
		}, this.cfgDomains.join('\n'));

		const opts = [
			['hourly', '每小时'],
			['6h', '每 6 小时'],
			['12h', '每 12 小时'],
			['daily', '每天 06:00'],
			['weekly', '每周'],
			['manual', '仅手动']
		];
		this.scheduleEl = E('select', { id: 'ch-schedule' },
			opts.map(o => E('option', { value: o[0] }, o[1])));
		this.scheduleEl.value = this.schedule;

		this.scheduleBadge = E('span', {
			class: 'anc-badge',
			style: 'background:rgba(128,128,128,.12);color:inherit;font-size:11px'
		}, SCHEDULE_TEXT[this.schedule] || this.schedule);

		const saveBtn = E('button', {
			class: 'btn',
			click: function () { self.handleSave(); }
		}, '保存');

		const cfgBody = E('div', {}, [
			E('div', { class: 'anc-title' }, [
				E('span', { class: 'anc-muted' }, '配置'),
				saveBtn
			]),
			this.domainsEl,
			E('div', { style: 'display:flex;align-items:center;gap:10px;margin-top:10px' }, [
				E('span', { class: 'anc-muted' }, '运行周期'),
				this.scheduleEl
			])
		]);

		this.statEl = E('div', {});
		this.gridEl = E('div', { class: 'anc-list' });
		this.heroEl = E('div', {}, [this.statEl, this.gridEl]);
		this.logEl = E('pre', { class: 'anc-log' });
		this.logCountEl = E('span', { class: 'anc-muted' });
		const logDetails = E('details', { class: 'anc-sep' }, [
			E('summary', { class: 'anc-muted', style: 'cursor:pointer' }, this.logCountEl),
			this.logEl
		]);

		this.runBtn = E('button', {
			class: 'btn primary',
			click: function () { self.handleRun(); }
		}, '立即运行');

		const body = E('div', { class: 'cbi-map' }, [
			E('style', {}, CSS),
			E('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:16px' }, [
				E('div', { style: 'display:flex;align-items:center;gap:9px' }, [
					anchorIcon(),
					E('h2', { style: 'margin:0;font-size:15px;font-weight:500' }, 'Anchor 锚定')
				]),
				E('div', { style: 'display:flex;align-items:center;gap:8px' }, [this.scheduleBadge, this.runBtn])
			]),
			card(E('div', {}, [this.heroEl, logDetails])),
			E('div', { class: 'anc-soft' }, cfgBody)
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
			const r = parsed.map[d] || { kind: 'wait', ip: '', hit: 0, sec: 0, time: '' };
			const s = STYLE[r.kind];
			if (r.kind === 'cn') cn++;
			else if (r.kind === 'ok') ok++;
			else if (r.kind === 'keep') keep++;
			else if (r.kind === 'miss') miss++;
			const cls = 'anc-row' + (r.kind === 'wait' ? ' is-wait' : r.kind === 'miss' ? ' is-miss' : '');
			const label = r.kind === 'cn' && r.ip ? r.ip : s.text;
			const det = E('details', { class: cls }, [
				E('summary', { title: d }, [
					E('span', { style: 'display:flex;align-items:center;gap:7px;min-width:0' }, [
						dot(s.color),
						E('span', { class: 'anc-ellip', style: 'font-size:12px' }, d)
					]),
					badge(label, s.color, s.bg, r.kind === 'cn' && !!r.ip)
				]),
				E('div', { class: 'anc-row-detail' },
					(r.ip ? 'IP  ' + r.ip + '\n' : '') +
					(r.hit ? '命中  ' + r.hit + '/3  ·  耗时  ' + r.sec + 's\n' : '') +
					(r.time ? '时间  ' + r.time : '暂无本轮结果'))
			]);
			det.open = !!this.expanded[d];
			const self = this;
			det.addEventListener('toggle', function () { self.expanded[d] = det.open; });
			this.gridEl.appendChild(det);
		}

		const good = cn + ok + keep;
		clear(this.statEl);
		this.statEl.appendChild(E('div', {
			style: 'display:flex;align-items:center;gap:20px;flex-wrap:wrap'
		}, [
			donut(cn, ok + keep, miss, total),
			E('div', { style: 'flex:1;min-width:130px' }, [
				E('div', { style: 'display:flex;align-items:baseline;gap:8px' }, [
					E('span', { class: 'anc-num' }, String(good)),
					E('span', { class: 'anc-muted', style: 'font-size:13px' }, '/ ' + total + ' 可达')
				]),
				E('div', { class: 'anc-muted' },
					(parsed.last ? parsed.last + (st.state === 'done' ? ' 完成' : ' 更新') : '尚未运行') +
					(parsed.first && parsed.last && st.state === 'done' ? ' · 耗时 ' + fmtDur(parsed.first, parsed.last) : ''))
			]),
			E('div', {
				style: 'display:flex;gap:20px;flex-wrap:wrap;border-left:1px solid rgba(128,128,128,.18);padding-left:20px'
			}, [
				E('div', {}, [
					E('div', { class: 'anc-muted', style: 'display:flex;align-items:center;gap:5px;font-size:11px' }, [dot(STYLE.cn.color), '国内段']),
					E('div', { style: 'font-size:18px;font-weight:500' }, String(cn))
				]),
				E('div', {}, [
					E('div', { class: 'anc-muted', style: 'display:flex;align-items:center;gap:5px;font-size:11px' }, [dot(STYLE.ok.color), '其它可达']),
					E('div', { style: 'font-size:18px;font-weight:500' }, String(ok + keep))
				]),
				E('div', {}, [
					E('div', { class: 'anc-muted', style: 'display:flex;align-items:center;gap:5px;font-size:11px' }, [dot(STYLE.miss.color), '未可达']),
					E('div', { style: 'font-size:18px;font-weight:500' }, String(miss))
				])
			])
		]));
		this.logEl.textContent = log.join('\n');
		this.logEl.scrollTop = this.logEl.scrollHeight;
		this.logCountEl.textContent = '原始日志（' + log.length + ' 条）';

		if (st.state === 'running') {
			this.runBtn.disabled = true;
		} else {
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
					self.schedule = r.schedule;
					self.scheduleBadge.textContent = SCHEDULE_TEXT[r.schedule] || r.schedule;
					ui.addNotification(null, E('p', {}, '已保存'));
				} else
					ui.addNotification(null, E('p', {}, '保存失败'));
			})
			.catch(function (e) {
				ui.addNotification(null, E('p', {}, '保存失败：' + e));
			});
	}
});
