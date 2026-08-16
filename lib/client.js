window.__ModuleLoader__.load({
	id: '@dsh-external/dsh-quota-cards',
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		const React = require('react');

		const API_ROUTE = '/_dsh/quota-cards/api';
		const SETTINGS_ROUTE = '/_dsh/quota-cards/api/settings';
		/** The plugin's settings namespace (must match the host registration). */
		const SETTINGS_NS = 'quota-cards';

		/** Manual-refresh debounce: clicks inside this window (and while a
		 *  request is in flight) are ignored, so rapid clicking cannot hammer
		 *  the upstream quota APIs. */
		const REFRESH_DEBOUNCE_MS = 2000;

		/** Call the plugin's same-origin API and unwrap the {ok,value} envelope. */
		async function api(path, init) {
			const response = await fetch(path, { credentials: 'same-origin', ...init });
			let body = null;
			try { body = await response.json(); } catch { body = null; }
			if (!response.ok || !body || body.ok !== true) {
				const message = body && body.error && body.error.message ? body.error.message : `HTTP ${response.status}`;
				throw new Error(message);
			}
			return body.value;
		}

		const CSS = [
			'.qc-card{display:inline-flex;align-items:center;gap:7px;height:26px;max-width:280px;padding:0 8px 0 9px;border:1px solid var(--dsw-alias-border-l2,#c8ccd4);background:var(--dsw-alias-bg-layer-2,#f4f6f8);border-radius:999px;font-size:11.5px;line-height:1;color:var(--dsw-alias-label-primary,#23272f);user-select:none;white-space:nowrap;overflow:hidden}',
			'.qc-card[data-state=error]{border-color:var(--dsw-alias-state-error-primary,#c62828)}',
			'.qc-badge{flex:none;display:inline-flex;align-items:center;gap:4px;font-weight:600;font-size:10.5px;letter-spacing:.02em}',
			'.qc-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary,#2e7d32);flex:none}',
			'.qc-dot[data-ok=false]{background:var(--dsw-alias-state-error-primary,#c62828)}',
			'.qc-dot[data-ok=muted]{background:var(--dsw-alias-label-caption,#9aa1ab)}',
			'.qc-value{font-variant-numeric:tabular-nums;font-weight:650}',
			'.qc-sep{opacity:.45;margin:0 1px}',
			'.qc-cells{display:inline-flex;align-items:center;gap:6px;min-width:0}',
			'.qc-cell{display:inline-flex;align-items:center;gap:3px;min-width:0}',
			'.qc-cell-label{color:var(--dsw-alias-label-secondary,#6b7280);font-size:10px}',
			'.qc-cell-value{font-variant-numeric:tabular-nums;font-weight:650}',
			'.qc-err{color:var(--dsw-alias-state-error-primary,#c62828);font-size:11px;max-width:150px;overflow:hidden;text-overflow:ellipsis}',
			'.qc-muted{color:var(--dsw-alias-label-secondary,#8a919c);font-size:11px}',
			'.qc-refresh{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);cursor:pointer;padding:2px;margin:0;display:inline-flex;border-radius:50%;flex:none;line-height:0}',
			'.qc-refresh:hover:not(:disabled){color:var(--dsw-alias-label-primary,#23272f);background:var(--dsw-alias-interactive-bg-hover,#e6e9ef)}',
			'.qc-refresh:disabled{opacity:.4;cursor:not-allowed}',
			'.qc-refresh svg{transition:transform .5s ease}',
			'.qc-refresh[data-spin=true] svg{animation:qc-spin .9s linear infinite}',
			'@keyframes qc-spin{to{transform:rotate(360deg)}}',
			/* settings page */
			'.qc-settings{display:flex;flex-direction:column;gap:14px;padding:10px 6px 18px;color:var(--dsw-alias-label-primary,#23272f);font-size:13px;max-width:760px}',
			'.qc-settings-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
			'.qc-settings-title{margin:0;font-size:14px;font-weight:600}',
			'.qc-card-panel{border:1px solid var(--dsw-alias-border-l1,#e2e5ea);border-radius:10px;overflow:hidden;background:var(--dsw-alias-bg-layer-1,#fff)}',
			'.qc-panel-title{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 14px;font-size:13px;font-weight:600;background:var(--dsw-alias-bg-layer-2,#f6f7f9);border-bottom:1px solid var(--dsw-alias-border-l1,#e2e5ea)}',
			'.qc-badge-status{font-size:11px;padding:2px 9px;border-radius:999px;font-weight:500}',
			'.qc-badge-status[data-ok=true]{background:rgba(46,125,50,.13);color:var(--dsw-alias-state-success-primary,#2e7d32)}',
			'.qc-badge-status[data-ok=false]{background:rgba(198,40,40,.1);color:var(--dsw-alias-state-error-primary,#c62828)}',
			'.qc-form{display:grid;grid-template-columns:minmax(0,1fr) 180px;gap:12px;align-items:end;padding:12px 14px}',
			'.qc-field{display:grid;gap:5px;min-width:0}',
			'.qc-field>span{font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b7280)}',
			'.qc-field input,.qc-field select{appearance:none;box-sizing:border-box;width:100%;height:32px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2,#c8ccd4);border-radius:7px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#23272f);font-size:12.5px}',
			'.qc-field input:focus,.qc-field select:focus{outline:2px solid var(--dsw-alias-brand-primary,#3d6ef7);outline-offset:-1px;border-color:transparent}',
			'.qc-save-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
			'.qc-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2,#c8ccd4);background:var(--dsw-alias-bg-layer-2,#f4f6f8);color:var(--dsw-alias-label-primary,#23272f);border-radius:7px;padding:6px 16px;cursor:pointer;font-size:12.5px;line-height:1.4}',
			'.qc-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#3d6ef7)}',
			'.qc-btn:disabled{opacity:.45;cursor:not-allowed}',
			'.qc-note{font-size:12px;color:var(--dsw-alias-state-success-primary,#2e7d32)}',
			'.qc-error{font-size:12px;color:var(--dsw-alias-state-error-primary,#c62828)}',
			'.qc-hint{font-size:11.5px;color:var(--dsw-alias-label-secondary,#8a919c);line-height:1.5;padding:0}',
			'.qc-form .qc-hint{grid-column:1/-1;margin-top:2px}',
			'@media(max-width:640px){.qc-form{grid-template-columns:1fr}}',
		].join('\n');

		function installStyles() {
			const id = '@dsh-external/dsh-quota-cards/client';
			const existing = document.querySelector(`style[data-plugin-css="${id}"]`);
			if (existing !== null) return () => {};
			const style = document.createElement('style');
			style.dataset.plugin = '@dsh-external/dsh-quota-cards';
			style.dataset.pluginCss = id;
			style.textContent = CSS;
			document.head.appendChild(style);
			return () => { style.remove(); };
		}

		/** `MM-DD HH:mm` from an ISO timestamp, for reset-time tooltips. */
		function fmtDateTime(iso) {
			if (!iso) return '—';
			const d = new Date(iso);
			if (Number.isNaN(d.getTime())) return '—';
			const p = (n) => (n < 10 ? `0${n}` : String(n));
			return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
		}

		/** `12.34` → `12.34`; `0` → `0.00`; non-number → `—`. */
		function fmtAmount(n) {
			if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
			return Number.isInteger(n) ? String(n) : n.toFixed(2);
		}

		/** Currency → symbol; unknown currencies render as a bare code. */
		function currencySymbol(currency) {
			if (currency === 'CNY' || currency === 'JPY') return '¥';
			if (currency === 'USD') return '$';
			if (currency === 'EUR') return '€';
			if (currency === 'GBP') return '£';
			return '';
		}

		/** A single balance entry rendered as a compact segment. */
		function DeepSeekBody(props) {
			const { data, error, configured } = props;
			if (!configured) {
				return React.createElement('span', { className: 'qc-muted', title: error || '未配置凭据' },
					React.createElement('span', { className: 'qc-badge' },
						React.createElement('span', { className: 'qc-dot', 'data-ok': 'false' }),
						'DeepSeek'),
					React.createElement('span', { className: 'qc-sep' }, '·'),
					'未配置密钥');
			}
			if (error) {
				return React.createElement('span', { className: 'qc-err', title: error }, error);
			}
			const infos = data && Array.isArray(data.balanceInfos) ? data.balanceInfos : [];
			const primary = infos[0] || null;
			if (primary === null) {
				return React.createElement('span', { className: 'qc-muted' }, '余额数据不可用');
			}
			const detail = infos.map((info) =>
				`${info.currency}: 总额 ${fmtAmount(info.totalBalance)} = 赠送 ${fmtAmount(info.grantedBalance)} + 充值 ${fmtAmount(info.toppedUpBalance)}`,
			).join('；');
			const currency = primary.currency || 'CNY';
			const symbol = currencySymbol(currency);
			const balanceText = symbol
				? `${symbol}${fmtAmount(primary.totalBalance)}`
				: `${currency} ${fmtAmount(primary.totalBalance)}`;
			return React.createElement('span', { className: 'qc-cells', title: `${detail}（点击刷新）` },
				React.createElement('span', { className: 'qc-badge' },
					React.createElement('span', { className: 'qc-dot', 'data-ok': data.isAvailable !== false ? 'true' : 'false' }),
					'DeepSeek'),
				React.createElement('span', { className: 'qc-sep' }, '·'),
				React.createElement('span', { className: 'qc-cell' },
					React.createElement('span', { className: 'qc-cell-label' }, currency),
					React.createElement('span', { className: 'qc-cell-value' }, balanceText)));
		}

		/** Three windows (5h rolling / weekly / monthly) of remaining usage. */
		function OpencodeBody(props) {
			const { data, error, configured } = props;
			if (!configured) {
				return React.createElement('span', { className: 'qc-muted', title: error || '未配置凭据' },
					React.createElement('span', { className: 'qc-badge' },
						React.createElement('span', { className: 'qc-dot', 'data-ok': 'false' }),
						'OpenCode Go'),
					React.createElement('span', { className: 'qc-sep' }, '·'),
					'未配置密钥');
			}
			if (error) {
				return React.createElement('span', { className: 'qc-err', title: error }, error);
			}
			const windows = [
				{ key: 'rolling', label: '5h' },
				{ key: 'weekly', label: '周' },
				{ key: 'monthly', label: '月' },
			];
			const cells = windows.map(({ key, label }) => {
				const win = data && data[key] ? data[key] : null;
				const percent = win && typeof win.percent === 'number' ? win.percent : null;
				// The API reports the USED share; the card shows the REMAINING share.
				const remaining = percent === null ? null : Math.max(0, Math.min(100, 100 - percent));
				const title = percent === null
					? `${label}: 不可用`
					: `${label}: 剩余 ${remaining}% · 已用 ${percent}%${win.resetsAt ? ` · 重置 ${fmtDateTime(win.resetsAt)}` : ''}`;
				return React.createElement('span', { className: 'qc-cell', key, title },
					React.createElement('span', { className: 'qc-cell-label' }, label),
					React.createElement('span', { className: 'qc-cell-value' }, remaining === null ? '—' : `${remaining}%`));
			});
			return React.createElement('span', { className: 'qc-cells' },
				React.createElement('span', { className: 'qc-badge' },
					React.createElement('span', { className: 'qc-dot', 'data-ok': 'true' }),
					'Go'),
				React.createElement('span', { className: 'qc-sep' }, '·'),
				...cells);
		}

		function RefreshIcon() {
			return React.createElement('svg', {
				viewBox: '0 0 16 16',
				width: '13',
				height: '13',
				'aria-hidden': true,
				fill: 'none',
				stroke: 'currentColor',
				strokeWidth: '1.5',
				strokeLinecap: 'round',
				strokeLinejoin: 'round',
			},
				React.createElement('path', { d: 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 1.8v3.2h-3.2' }));
		}

		/**
		 * The quota card mounted at the left end of the composer tool row.
		 * Follows the session's selected model (re-checked on mount, after each
		 * finished turn, on connection resets, and on every auto-refresh tick)
		 * and renders the matching quota readout with a debounced refresh button.
		 */
		function QuotaCard(props) {
			const { sessionId, session, fetchModels } = props;
			const initialState = {
				status: 'loading',
				provider: '',
				model: '',
				kind: 'unsupported',
				configured: false,
				error: '',
				data: null,
				lastUpdated: 0,
				intervalMs: 600000,
			};
			const [state, setState] = React.useState(initialState);
			const [refreshing, setRefreshing] = React.useState(false);

			const stateRef = React.useRef(state);
			const refreshingRef = React.useRef(false);
			const generationRef = React.useRef(0);
			const timerRef = React.useRef(null);
			const cooldownRef = React.useRef(0);
			const sessionIdRef = React.useRef(sessionId);
			const runningRef = React.useRef(Boolean(session && session.running));
			const refreshRef = React.useRef(null);

			const applyState = (patch) => {
				stateRef.current = { ...stateRef.current, ...patch };
				setState(stateRef.current);
			};
			const setRefreshingBoth = (value) => {
				refreshingRef.current = value;
				setRefreshing(value);
			};

			const scheduleNext = (intervalMs) => {
				if (timerRef.current !== null) clearTimeout(timerRef.current);
				timerRef.current = setTimeout(() => {
					timerRef.current = null;
					if (refreshRef.current) void refreshRef.current(false);
				}, intervalMs > 0 ? intervalMs : 600000);
			};

			/** One full refresh cycle: resolve the model, then fetch its quota.
			 *  `force` = manual refresh: bypasses the host cache AND drives the
			 *  button spinner; automatic refreshes run silently. */
			const refresh = async (force) => {
				const currentSessionId = sessionIdRef.current;
				if (!currentSessionId) return;
				const manual = force === true;
				const generation = ++generationRef.current;
				if (manual) setRefreshingBoth(true);
				try {
					// 1. Resolve the current provider/model from the authoritative
					//    session.models RPC (mirrors the composer model seat).
					let provider = stateRef.current.provider;
					let model = stateRef.current.model;
					try {
						const { result } = await fetchModels(currentSessionId);
						if (result && result.ok) {
							const current = result.value && result.value.current;
							if (current && typeof current.provider === 'string' && current.provider) {
								provider = current.provider;
								model = typeof current.model === 'string' ? current.model : '';
							}
						}
					} catch {
						// Keep the last known provider; the card still renders.
					}
					if (!provider) {
						if (generation === generationRef.current) {
							applyState({
								status: 'ready',
								provider: '',
								model: '',
								kind: 'unsupported',
								configured: false,
								error: '无法获取当前模型',
								data: null,
							});
							scheduleNext(stateRef.current.intervalMs);
						}
						return;
					}
					// 2. Fetch the quota readout (host resolves credentials).
					// The client's model (from session.models) is authoritative;
					// the host's model field is only a fallback.
					const query = new URLSearchParams({
						sessionId: currentSessionId,
						provider,
						...(force ? { force: '1' } : {}),
					});
					const value = await api(`${API_ROUTE}?${query.toString()}`);
					if (generation !== generationRef.current) return;
					applyState({
						status: 'ready',
						provider: provider || value.provider || '',
						model: model || value.model || '',
						kind: value.kind || 'unsupported',
						configured: value.configured === true,
						error: value.error || '',
						data: value.data || null,
						lastUpdated: value.fetchedAt || Date.now(),
						intervalMs: value.intervalMs || stateRef.current.intervalMs,
					});
					scheduleNext(stateRef.current.intervalMs);
				} catch (error) {
					if (generation !== generationRef.current) return;
					// Keep the last kind/configured/provider; surface the error.
					applyState({
						status: 'ready',
						error: String(error && error.message ? error.message : error),
						data: null,
					});
					scheduleNext(stateRef.current.intervalMs);
				} finally {
					if (generation === generationRef.current && manual) setRefreshingBoth(false);
				}
			};
			refreshRef.current = refresh;

			// Initial load and per-session reload.
			React.useEffect(() => {
				sessionIdRef.current = sessionId;
				generationRef.current += 1;
				applyState(initialState);
				setRefreshingBoth(false);
				if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
				if (sessionId) void refreshRef.current(false);
				// The refresh body is stable through refreshRef; this effect runs
				// only when the session identity changes (the entry remounts per
				// session anyway, so this is a safety net).
				return () => {
					generationRef.current += 1;
					if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
				};
			}, [sessionId]);

			// A finished turn may have switched the model (requestHeader updated
			// host-side): re-check after `running` flips to false.
			const running = Boolean(session && session.running);
			React.useEffect(() => {
				const wasRunning = runningRef.current;
				runningRef.current = running;
				if (wasRunning && !running) {
					if (refreshRef.current) void refreshRef.current(false);
				}
			}, [running]);

			// The user starting to compose is the moment a model switch matters:
			// re-check the model (and quota) once when the draft goes empty→filled.
			const draftNonEmpty = Boolean(props.input && typeof props.input.draft === 'string' && props.input.draft.length > 0);
			const prevDraftRef = React.useRef(false);
			React.useEffect(() => {
				const was = prevDraftRef.current;
				prevDraftRef.current = draftNonEmpty;
				if (draftNonEmpty && !was && refreshRef.current) void refreshRef.current(false);
			}, [draftNonEmpty]);

			// Global invalidation: settings changed (interval/credential) or the
			// connection was re-established — re-check the model and quota.
			// A settings change forces the fetch so the new interval/credential
			// applies immediately instead of waiting out the host cache TTL.
			// The event subscriber is read through a ref so this effect runs once
			// per mount regardless of the injected prop's identity.
			const onEventRef = React.useRef(props.onEvent);
			onEventRef.current = props.onEvent;
			React.useEffect(() => {
				const onEvent = onEventRef.current;
				if (typeof onEvent !== 'function') return () => {};
				const offSettings = onEvent('settings/changed', (namespace) => {
					if (namespace === SETTINGS_NS && refreshRef.current) void refreshRef.current(true);
				});
				const offReset = onEvent('connection/reset', () => {
					if (refreshRef.current) void refreshRef.current(false);
				});
				return () => { offSettings(); offReset(); };
			}, []);

			// Debounced manual refresh: leading edge fires immediately; further
			// clicks inside the cooldown window (or while a request is running)
			// are ignored.
			const onManualRefresh = () => {
				const now = Date.now();
				if (refreshingRef.current || now < cooldownRef.current) return;
				cooldownRef.current = now + REFRESH_DEBOUNCE_MS;
				void refreshRef.current(true);
			};

			const titleBits = [];
			if (state.provider) titleBits.push(state.provider);
			if (state.model) titleBits.push(state.model);
			if (state.lastUpdated) titleBits.push(`更新于 ${fmtDateTime(new Date(state.lastUpdated).toISOString())}`);
			if (titleBits.length > 0) titleBits.push('点击刷新');

			let body;
			if (state.status === 'loading') {
				body = React.createElement('span', { className: 'qc-muted' }, '读取中…');
			} else if (state.kind === 'deepseek') {
				body = React.createElement(DeepSeekBody, {
					data: state.data,
					error: state.error,
					configured: state.configured,
				});
			} else if (state.kind === 'opencode') {
				body = React.createElement(OpencodeBody, {
					data: state.data,
					error: state.error,
					configured: state.configured,
				});
			} else {
				body = React.createElement('span', { className: 'qc-muted', title: state.error || '当前模型无额度卡' },
					'当前模型无额度卡');
			}

			return React.createElement('div', {
				className: 'qc-card',
				'data-state': state.error ? 'error' : undefined,
				title: titleBits.join(' · '),
			},
				body,
				React.createElement('button', {
					type: 'button',
					className: 'qc-refresh',
					'data-spin': refreshing ? 'true' : undefined,
					disabled: refreshing || state.status === 'loading',
					'aria-label': '刷新额度',
					title: '刷新额度',
					onClick: onManualRefresh,
				}, React.createElement(RefreshIcon)));
		}

		// ---- Settings page ---------------------------------------------------

		const INTERVAL_OPTIONS = [1, 5, 10, 30, 60];

		function QuotaSettingsSection() {
			const [snapshot, setSnapshot] = React.useState(null);
			const [draft, setDraft] = React.useState(null);
			const [error, setError] = React.useState('');
			const [note, setNote] = React.useState('');
			const [saving, setSaving] = React.useState(false);

			const load = async () => {
				setError('');
				try {
					const value = await api(SETTINGS_ROUTE);
					setSnapshot(value);
					const settings = value.settings && value.settings.value ? value.settings.value : {};
					setDraft({
						deepseek: {
							credential: settings.deepseek && settings.deepseek.credential ? settings.deepseek.credential : 'DEEPSEEK_API_KEY',
							intervalMin: settings.deepseek && INTERVAL_OPTIONS.includes(settings.deepseek.intervalMin) ? settings.deepseek.intervalMin : 10,
						},
						opencode: {
							credential: settings.opencode && settings.opencode.credential ? settings.opencode.credential : 'OPENCODE_GO_API_KEY',
							intervalMin: settings.opencode && INTERVAL_OPTIONS.includes(settings.opencode.intervalMin) ? settings.opencode.intervalMin : 10,
						},
					});
				} catch (err) {
					setError(String(err && err.message ? err.message : err));
				}
			};
			React.useEffect(() => { void load(); }, []);

			const save = async () => {
				if (!snapshot || !draft) return;
				setSaving(true);
				setError('');
				setNote('');
				try {
					const revision = snapshot.settings ? snapshot.settings.revision : 0;
					const value = await api(SETTINGS_ROUTE, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							action: 'save',
							expectedRevision: revision,
							value: draft,
						}),
					});
					setSnapshot(value);
					setNote('已保存并生效。');
				} catch (err) {
					setError(String(err && err.message ? err.message : err));
				} finally {
					setSaving(false);
				}
			};

			const updateDraft = (providerKey, field, fieldValue) => {
				setDraft((current) => {
					if (current === null) return current;
					return {
						...current,
						[providerKey]: { ...current[providerKey], [field]: fieldValue },
					};
				});
			};

			const renderIntervalSelect = (value, onChange) => React.createElement('select', {
				value,
				onChange: (event) => onChange(Number(event.target.value)),
			}, INTERVAL_OPTIONS.map((minutes) => React.createElement('option', { value: minutes, key: minutes }, `${minutes} 分钟`)));

			const renderPanel = (props) => {
				const { providerKey, title, credential, intervalMin, credentialState, onCredential, onInterval } = props;
				const configured = Boolean(credentialState && credentialState.configured);
				return React.createElement('div', { className: 'qc-card-panel' },
					React.createElement('div', { className: 'qc-panel-title' },
						React.createElement('span', null, title),
						React.createElement('span', {
							className: 'qc-badge-status',
							'data-ok': configured ? 'true' : 'false',
							title: configured
								? `凭据 ${credential} 已配置${credentialState.source ? `（来源：${credentialState.source}）` : ''}`
								: `凭据 ${credential} 尚未配置`,
						}, configured ? '已配置' : '未配置')),
					React.createElement('div', { className: 'qc-form' },
						React.createElement('label', { className: 'qc-field' },
							React.createElement('span', null, 'Credential 引用'),
							React.createElement('input', {
								type: 'text',
								value: credential,
								spellCheck: false,
								placeholder: providerKey === 'deepseek' ? 'DEEPSEEK_API_KEY' : 'OPENCODE_GO_API_KEY',
								onChange: (event) => onCredential(event.target.value),
							})),
						React.createElement('label', { className: 'qc-field' },
							React.createElement('span', null, '自动刷新周期'),
							renderIntervalSelect(intervalMin, onInterval)),
						React.createElement('span', { className: 'qc-hint' },
							providerKey === 'deepseek' ? '刷新余额，仅在本机 Host 内请求，密钥不会发送到浏览器。' : '5小时/每周/每月剩余 Token 流量。')));
			};

			if (snapshot === null && error === '') {
				return React.createElement('div', { className: 'qc-settings' }, '加载中…');
			}

			const writable = snapshot ? snapshot.writable === true : false;
			const credentials = snapshot && snapshot.credentials ? snapshot.credentials : { deepseek: null, opencode: null };
			const busy = saving || draft === null;

			return React.createElement('div', { className: 'qc-settings' },
				React.createElement('div', { className: 'qc-settings-head' },
					React.createElement('h3', { className: 'qc-settings-title' }, '额度查询'),
					React.createElement('button', { className: 'qc-btn', disabled: busy, onClick: () => { void load(); } }, '重新加载'),
					error ? React.createElement('span', { className: 'qc-error' }, error) : null,
					note ? React.createElement('span', { className: 'qc-note' }, note) : null),
				!writable ? React.createElement('div', { className: 'qc-error' }, '当前 Settings 提供方为只读，无法保存。') : null,
				draft === null ? null : React.createElement(React.Fragment, null,
					renderPanel({
						providerKey: 'deepseek',
						title: 'DeepSeek 余额',
						credential: draft.deepseek.credential,
						intervalMin: draft.deepseek.intervalMin,
						credentialState: credentials.deepseek,
						onCredential: (value) => updateDraft('deepseek', 'credential', value),
						onInterval: (value) => updateDraft('deepseek', 'intervalMin', value),
					}),
					renderPanel({
						providerKey: 'opencode',
						title: 'OpenCode Go 流量',
						credential: draft.opencode.credential,
						intervalMin: draft.opencode.intervalMin,
						credentialState: credentials.opencode,
						onCredential: (value) => updateDraft('opencode', 'credential', value),
						onInterval: (value) => updateDraft('opencode', 'intervalMin', value),
					}),
					React.createElement('div', { className: 'qc-save-row' },
						React.createElement('button', {
							className: 'qc-btn',
							disabled: !writable || busy,
							onClick: () => { void save(); },
						}, saving ? '保存中…' : '保存并生效'))));
		}

		exports.inject = ['slots', 'connection'];
		exports.apply = function apply(ctx) {
			ctx.effect(installStyles, 'dsh-quota-cards: styles');
			const slots = ctx.slots;
			const connection = ctx.connection;

			slots.inject('conversation.input.left', () => slots.register(
				{
					name: 'conversation.input.left',
					id: 'quota-cards',
					order: 0,
					inject: () => ({
						fetchModels: (sessionId) => connection.api.sessions.models({ sessionId }),
						onEvent: (type, fn) => ctx.on(type, fn),
					}),
				},
				(props) => React.createElement(QuotaCard, props),
			));

			slots.inject('settings.section', () => slots.register(
				{ name: 'settings.section', id: 'quota-cards', order: 42, label: () => '额度查询' },
				() => React.createElement(QuotaSettingsSection),
			));
		};

		return module.exports;
	}
});
