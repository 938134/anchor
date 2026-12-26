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

function card(title, body, right) {
	return E('div', {
		style: 'background:var(--card);border:0.5px solid var(--border);border-radius:var(--border-radius-lg);padding:14px 18px;margin-bottom:16px'
	}, [
		E('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:12px' }, [
			E('div', { style: 'font-size:14px;font-weight:500' }, title),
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

		this.domainsEl = E('textarea', {
			id: 'ch-domains',
			rows: 8,
			spellcheck: 'false',
			style: 'width:100%;box-sizing:border-box;font-family:monospace;line-height:1.6;resize:vertical'
		}, (cfg.domains || []).join('\n'));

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
			E('div', { style: 'font-size:12px;color:var(--muted-foreground);margin-bottom:6px' }, '域名列表'),
			this.domainsEl,
			E('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-top:12px' }, [
				E('div', { style: 'display:flex;align-items:center;gap:10px' }, [
					E('span', { style: 'font-size:12px;color:var(--muted-foreground)' }, '运行周期'),
					this.scheduleEl
				]),
				saveBtn
			])
		]);

		this.statusEl = E('span', { style: 'font-size:12px;color:var(--muted-foreground)' }, '');
		this.logEl = E('pre', {
			id: 'ch-log',
			style: 'background:var(--muted);padding:10px 12px;border-radius:var(--border-radius-md);font-family:monospace;font-size:12px;line-height:1.7;max-height:320px;overflow:auto;white-space:pre-wrap;margin:0'
		}, '');

		const runBtn = E('button', {
			class: 'btn',
			click: function () { self.handleRun(); }
		}, '立即运行');

		const runBody = this.logEl;

		const body = E('div', { class: 'cbi-map' }, [
			E('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:16px' }, [
				E('h2', { style: 'margin:0;font-size:15px;font-weight:500' }, 'Anchor 锚定'),
				E('span', { style: 'font-size:12px;color:var(--muted-foreground)' }, '一行一个域名 · 保存即生效')
			]),
			card('配置', cfgBody),
			card('运行与日志', runBody,
				E('div', { style: 'display:flex;align-items:center;gap:10px' }, [this.statusEl, runBtn]))
		]);

		this.updateStatus(st);
		if (st.state === 'running')
			this.startPoll();

		return body;
	},

	updateStatus: function (st) {
		const log = st.log || [];
		this.logEl.textContent = log.join('\n');
		this.logEl.scrollTop = this.logEl.scrollHeight;
		if (st.state === 'running') {
			this.statusEl.textContent = '运行中 ' + (st.done || 0) + '/' + (st.total || 0);
		} else if (st.state === 'done') {
			this.statusEl.textContent = '上次完成 ' + (st.ok || 0) + '/' + (st.total || 0);
		} else {
			this.statusEl.textContent = '尚未运行';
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
				self.startPoll();
			})
			.catch(function (e) {
				ui.addNotification(null, E('p', {}, '启动失败：' + e));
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
				if (r && r.saved)
					ui.addNotification(null, E('p', {}, '已保存，周期：' + r.schedule));
				else
					ui.addNotification(null, E('p', {}, '保存失败'));
			})
			.catch(function (e) {
				ui.addNotification(null, E('p', {}, '保存失败：' + e));
			});
	}
});
