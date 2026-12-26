/**
 * context-cost-panel（client）
 *
 * 一级侧栏入口「费用统计」：按渠道（provider）列 token 用量与估算费用。
 * 只读：数据来自宿主 /api/context-cost/usage。
 */
window.__ModuleLoader__.load({
  id: 'dsh-cost-lens',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
const PANEL_ID = 'context-cost-panel';
const RIGHT_KIND = 'context-cost-panel';
const RIGHT_ID = 'dsh-cost-lens/right';
const USAGE_URL = '/api/context-cost/usage';
const PREFS_URL = '/api/context-cost/prefs';
const SESSION_URL = '/api/context-cost/session';
const SESSION_STREAM_URL = '/api/context-cost/session-stream';
const USAGE_STREAM_URL = '/api/context-cost/usage-stream';
const SESSION_POLL_MS = 5000;
const REFRESH_MS = 10000;
// 页脚版本号：重启/刷新后一眼看出面板 bundle 是不是新的
const PANEL_VERSION = '0.6.2';
// 默认隐藏的通用渠道（没有记录 provider 的用量）；面板里点「隐藏」的渠道另存 prefs.json 的 hiddenProviders
const DEFAULT_HIDDEN_PROVIDER = '(未记录渠道)';

/**
 * 金额配色：明暗两套固定色。
 * 实测这台机器上颜色走 CSS 变量/类选择器会被外部规则吃掉（字重生效、颜色不生效），
 * 所以关键位置全部用 inline style 兜底，同时把变量挂到根节点上供描边/浅底使用。
 */
const MONEY_THEME = {
  dark: { color: '#7b93ff', soft: 'rgba(77,107,254,.18)', line: 'rgba(122,150,255,.5)' },
  light: { color: '#2f4ed6', soft: 'rgba(47,78,214,.09)', line: 'rgba(47,78,214,.28)' },
};
function moneyTheme(scheme) {
  return MONEY_THEME[scheme] || MONEY_THEME.dark;
}

const RANGES = [
  ['today', '今天'],
  ['yesterday', '昨天'],
  ['7d', '近 7 天'],
  ['30d', '近 30 天'],
  ['month', '本月'],
  ['lastmonth', '上月'],
  ['all', '全部'],
];
// 记住上次选的时间范围（关掉面板/切页再回来不重置）
const RANGE_KEY = 'cc.range';
const DEFAULT_RANGE = '7d';
const RANGE_IDS = new Set(RANGES.map(([id]) => id));
/** 从 localStorage 读上次的范围；非法值/读取失败回退默认 7 天。storage 入参便于单测。 */
function readSavedRange(storage) {
  try {
    const saved = storage && storage.getItem(RANGE_KEY);
    return saved && RANGE_IDS.has(saved) ? saved : DEFAULT_RANGE;
  } catch {
    return DEFAULT_RANGE;
  }
}

const CSS = `
.cc-root{--cc-bg:var(--dsw-alias-bg-layer-1);--cc-base:var(--dsw-alias-bg-base);--cc-sub:var(--dsw-alias-bg-layer-2);--cc-fg:var(--dsw-alias-label-primary);--cc-muted:var(--dsw-alias-label-secondary);--cc-line:var(--dsw-alias-border-l2);--cc-accent:#4d6bfe;--cc-money:#4d6bfe;--cc-money-soft:rgba(77,107,254,.14);--cc-money-line:rgba(77,107,254,.35);--cc-warn:#f5a623;height:100%;overflow:auto;background:var(--cc-base);color:var(--cc-fg);font-size:13px;line-height:1.5;padding:16px 18px 24px;box-sizing:border-box;container-type:inline-size;container-name:cc}
/* 金额强调色不依赖 --dsw-alias-brand-primary：实测该 token 在本机解析失败（文字保持默认色），改为按明暗取固定色值 */
.cc-scheme-dark{--cc-accent:#7b93ff;--cc-money:#7b93ff;--cc-money-soft:rgba(77,107,254,.18);--cc-money-line:rgba(122,150,255,.5);--cc-warn:#f5a623}
.cc-scheme-light{--cc-accent:#2f4ed6;--cc-money:#2f4ed6;--cc-money-soft:rgba(47,78,214,.09);--cc-money-line:rgba(47,78,214,.28);--cc-warn:#b06000}
.cc-right{padding:10px 12px 18px;font-size:12px}
.cc-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.cc-title{font-size:17px;font-weight:700;margin:0}
.cc-sub{color:var(--cc-muted);font-size:11px}
.cc-btn{border:1px solid var(--cc-line);background:var(--cc-sub);color:var(--cc-fg);border-radius:7px;padding:4px 10px;font:inherit;font-size:12px;cursor:pointer}
.cc-btn:hover{border-color:var(--cc-accent)}
.cc-btn[data-active="1"]{border-color:var(--cc-accent);color:var(--cc-accent)}
.cc-card{background:var(--cc-bg);border:1px solid var(--cc-line);border-radius:10px;padding:10px 12px;margin-bottom:12px;min-width:0;overflow:hidden}
.cc-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}
.cc-kpi{background:var(--cc-sub);border:1px solid var(--cc-line);border-radius:8px;padding:8px 10px;min-width:0}
.cc-kpi b{display:block;font-size:17px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.cc-kpi span{color:var(--cc-muted);font-size:10.5px}
/* 费用是主指标：加粗放大 + 蓝色描边/浅底；颜色走 --cc-money（明暗两套固定色，不依赖品牌 token） */
.cc-kpi--cost{background:var(--cc-sub);background:var(--cc-money-soft);border-color:var(--cc-money);box-shadow:inset 0 0 0 1px var(--cc-money-line)}
.cc-kpi--cost b{font-size:24px;font-weight:700;color:var(--cc-money);letter-spacing:-.4px}
.cc-kpi--cost span{color:var(--cc-fg);opacity:.72}
.cc-tablewrap{width:100%;max-width:100%;overflow-x:auto;overscroll-behavior-x:contain}
.cc-table{width:100%;border-collapse:collapse;font-size:12px}
.cc-table th{text-align:left;color:var(--cc-muted);font-weight:600;font-size:10.5px;padding:6px 8px;border-bottom:1px solid var(--cc-line);white-space:nowrap}
.cc-table td{padding:8px;border-bottom:1px solid var(--cc-line);vertical-align:top}
.cc-table td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.cc-table tr:last-child td{border-bottom:0}
.cc-chan{font-weight:600;overflow-wrap:anywhere}
.cc-chan small{display:block;color:var(--cc-muted);font-weight:400;font-size:10px;margin-top:2px;overflow-wrap:anywhere}
.cc-money{display:inline-flex;flex-direction:column;align-items:flex-end;gap:1px}
.cc-money small{display:block;color:var(--cc-muted);font-weight:400;font-size:10px}
.cc-cost{color:var(--cc-money);font-weight:700;font-variant-numeric:tabular-nums}
.cc-money .cc-cost{font-size:13.5px}
.cc-sum .cc-cost{font-size:13.5px}
.cc-name{cursor:text;border-bottom:1px dashed transparent}
.cc-name:hover{border-bottom-color:var(--cc-line)}
.cc-hidebtn{margin-left:6px;font:inherit;font-size:10.5px;color:var(--cc-muted);background:none;border:0;padding:0;cursor:pointer;text-decoration:underline}
.cc-hidebtn:hover{color:var(--cc-warn)}
.cc-hiddenrow{margin-top:6px;color:var(--cc-muted);font-size:10.5px;display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.cc-hiddenchip{font:inherit;font-size:10.5px;border:1px solid var(--cc-line);border-radius:6px;background:var(--cc-sub);color:var(--cc-fg);padding:1px 6px;cursor:pointer}
.cc-hiddenchip:hover{border-color:var(--cc-accent)}
.cc-edit{font:inherit;font-size:12px;padding:1px 4px;border:1px solid var(--cc-accent);border-radius:4px;background:var(--cc-sub);color:var(--cc-fg);width:100%;box-sizing:border-box}
.cc-sum{font-weight:700}
.cc-warn{color:var(--cc-warn)}
.cc-ok{color:var(--dsw-alias-state-success-primary,#30a46c)}
.cc-note{color:var(--cc-muted);font-size:10.5px;margin-top:8px;line-height:1.6}
.cc-ver{color:var(--cc-muted);font-size:9.5px;margin-top:6px;opacity:.7}
.cc-empty{color:var(--cc-muted);padding:18px 4px;text-align:center}
/* 容器查询必须放在基础规则之后，否则同权重的基础规则会覆盖窄屏覆盖值 */
@container cc (max-width:900px){
.cc-table{font-size:11px}
.cc-table th{font-size:9.5px;padding:5px 4px}
.cc-table td{padding:6px 4px}
.cc-table td.num{letter-spacing:-.2px}
.cc-kpis{grid-template-columns:repeat(auto-fit,minmax(124px,1fr))}
.cc-kpi b{font-size:15px}
.cc-kpi--cost b{font-size:19px;letter-spacing:-.3px}
.cc-chan small{font-size:9.5px}
.cc-note{font-size:10px}
}
@container cc (max-width:660px){
.cc-table thead{display:none}
.cc-table,.cc-table tbody,.cc-table tfoot,.cc-table tr,.cc-table td{display:block;width:auto}
.cc-table tr{border:1px solid var(--cc-line);border-radius:8px;background:var(--cc-sub);padding:8px 10px;margin:0 0 8px}
.cc-table td{border:0;padding:2px 0;display:flex;justify-content:space-between;align-items:baseline;gap:12px;text-align:left;white-space:normal;vertical-align:baseline}
.cc-table td.num{text-align:right;letter-spacing:0}
.cc-table td[data-label]::before{content:attr(data-label);color:var(--cc-muted);font-size:10.5px;flex:0 0 auto}
.cc-table td.cc-provider{display:block;padding-bottom:6px;border-bottom:1px solid var(--cc-line);margin-bottom:4px}
.cc-table td.cc-provider::before{content:none}
.cc-table td.cc-empty{display:block;text-align:center}
.cc-table tfoot tr{background:transparent;border-style:dashed;padding:8px 10px}
.cc-table tfoot td:first-child{display:block;margin-bottom:2px}
.cc-money{align-items:flex-end}
.cc-money .cc-cost,.cc-sum .cc-cost{font-size:15px}
.cc-kpi--cost b{font-size:20px}
}
.cc-topcost{appearance:none;display:inline-flex;align-items:center;gap:6px;height:28px;max-width:240px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2,#d4d4d8);border-radius:8px;background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-secondary,#777);font:inherit;font-size:12px;line-height:1;white-space:nowrap;box-sizing:border-box;flex:none;font-variant-numeric:tabular-nums;overflow:hidden;cursor:pointer;user-select:none;transition:transform .12s ease,border-color .12s ease,background-color .12s ease,opacity .12s ease}
.cc-topcost:hover{border-color:var(--dsw-alias-border-l1,#a8a8b0)}
.cc-topcost:active{transform:scale(.96)}
.cc-topcost:focus-visible{outline:2px solid var(--cc-accent,#4d6bfe);outline-offset:2px}
.cc-topcost[data-has-subagents="1"]:hover{border-color:var(--cc-accent,#4d6bfe)}
.cc-topcost-label{font-weight:500}
.cc-topcost[data-has-subagents="1"] .cc-topcost-label{font-weight:600}
.cc-topcost-value{font-weight:700;letter-spacing:.1px}
.cc-topcost[data-live="0"] .cc-topcost-value{opacity:.72}
@container (max-width:760px){
.cc-topcost{padding:0 8px;gap:4px}
}
`;

/**
 * 注入面板样式。
 * 关键：DSH 热换客户端模块时页面不会整页刷新，旧的 <style id="cc-style"> 会留在 DOM 里；
 * 早期实现「已存在就跳过」会导致 JS 更新了、CSS 还是旧版（本次费用颜色失效就是这么来的）。
 * 现在按版本号校验，版本变了就原地替换内容。
 */
function ensureCss() {
  if (typeof document === 'undefined') return;
  const prev = document.getElementById('cc-style');
  if (prev && prev.getAttribute('data-ver') === PANEL_VERSION) return;
  const style = prev || document.createElement('style');
  style.id = 'cc-style';
  if (style.setAttribute) style.setAttribute('data-ver', PANEL_VERSION);
  style.textContent = CSS;
  if (!prev) document.head.appendChild(style);
}

function fmt(n) {
  if (!Number.isFinite(n)) return '—';
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function money(n) {
  if (!Number.isFinite(n)) return '—';
  if (n >= 1) return `¥${n.toFixed(2)}`;
  return `¥${n.toFixed(4)}`;
}

/**
 * token 数自适应单位：K=千 / M=百万 / B=十亿；不足 1000 显示整数。
 * 表格/看板只显示概览，精确值放在 title 悬停与 fmt() 里。
 */
function fmtCompact(n) {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  const units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  for (let i = 0; i < units.length; i += 1) {
    const [base, unit] = units[i];
    if (abs < base) continue;
    const text = (n / base).toFixed(2).replace(/\.?0+$/, '');
    // 999.6K 四舍五入后会变成 1000K，进位到上一级（这里是 M）
    if (Math.abs(Number(text)) >= 1000 && i > 0) {
      const [pBase, pUnit] = units[i - 1];
      return `${(n / pBase).toFixed(2).replace(/\.?0+$/, '')}${pUnit}`;
    }
    return `${text}${unit}`;
  }
  return String(Math.round(n));
}

const TOKEN_UNIT_HINT = '单位自适应：K=千、M=百万、B=十亿；悬停看精确值';

function timeShort(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 当前主题明暗：优先读主题服务，其次系统偏好，最后暗色。 */
function readScheme(ctx) {
  try {
    const scheme = ctx?.get?.('theme')?.getTheme?.()?.active?.colorScheme;
    if (scheme === 'light' || scheme === 'dark') return scheme;
  } catch { /* 主题服务不可用 */ }
  try {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
  } catch { /* 忽略 */ }
  return 'dark';
}

/** 订阅 theme/change，面板内切换亮暗时即时换色。 */
function useColorScheme(ctx) {
  const [scheme, setScheme] = React.useState(() => readScheme(ctx));
  React.useEffect(() => {
    let off;
    try {
      off = ctx?.on?.('theme/change', (snap) => {
        const next = snap?.active?.colorScheme;
        if (next === 'light' || next === 'dark') setScheme(next);
      });
    } catch { /* 没有主题服务 */ }
    return () => { try { off?.(); } catch { /* 已卸载 */ } };
  }, []);
  return scheme;
}

const COST_MODE_LABELS = { all: '全', self: '本会话', subagents: '子代理' };
const COST_MODE_ORDER = ['all', 'self', 'subagents'];
const EMPTY_COST_SCOPE = { cost: 0, costKnown: true, unpricedTokens: 0, hit: 0, miss: 0, out: 0, total: 0, calls: 0, lastAt: 0 };
function nextCostMode(mode) {
  const index = COST_MODE_ORDER.indexOf(mode);
  return COST_MODE_ORDER[(index + 1) % COST_MODE_ORDER.length];
}

/** 会话右上角徽标的金额文本；含未定价模型时用 + 或「未定价」明确标出。 */
function sessionCostValue(data) {
  if (!data) return '—';
  const cost = Number(data.cost) || 0;
  const unpriced = data.costKnown === false && (Number(data.total) || 0) > 0;
  if (unpriced && cost === 0) return '未定价';
  const base = cost === 0 ? '¥0.00' : money(cost);
  return unpriced ? `${base}+` : base;
}

/**
 * 当前会话的实时估算：五秒轮询兜底，同时读取 host 的 SSE 推送（每条 usage 事件后更新）。
 * 连接断开时保留上次数字并自动重连；不阻塞会话页面。
 */
function useSessionEstimate(sessionId) {
  const [state, setState] = React.useState({ sessionId: '', loading: true, data: null, error: '', live: false });
  React.useEffect(() => {
    let alive = true;
    let streamController = null;
    let retryTimer = null;
    let retryDelay = 1000;
    const sid = sessionId;
    const snapshotController = new AbortController();
    setState({ sessionId: sid, loading: true, data: null, error: '', live: false });
    const accept = (data, live) => {
      if (!alive || !data) return;
      setState((prev) => {
        if (prev.sessionId === sid && prev.data && (data.generatedAt || 0) < (prev.data.generatedAt || 0)) return prev;
        return {
          sessionId: sid,
          loading: false,
          data,
          error: '',
          live: live || (prev.sessionId === sid && prev.live),
        };
      });
    };
    const failSnapshot = (err) => {
      if (!alive) return;
      setState((prev) => prev.data ? prev : { ...prev, loading: false, error: String(err?.message || err) });
    };
    const failStream = (err) => {
      if (!alive) return;
      setState((prev) => ({
        ...prev,
        live: false,
        error: prev.data ? prev.error : String(err?.message || err),
      }));
    };
    const loadSnapshot = async () => {
      try {
        const res = await fetch(`${SESSION_URL}?id=${encodeURIComponent(sid)}`, {
          signal: snapshotController.signal, cache: 'no-store',
        });
        const body = await res.json();
        if (!body?.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
        accept(body.data, false);
      } catch (err) {
        if (err?.name !== 'AbortError') failSnapshot(err);
      }
    };
    const openStream = async () => {
      if (!alive) return;
      streamController = new AbortController();
      try {
        const res = await fetch(`${SESSION_STREAM_URL}?id=${encodeURIComponent(sid)}`, {
          signal: streamController.signal,
          cache: 'no-store',
          headers: { accept: 'text/event-stream' },
        });
        if (!res.ok || !res.body) throw new Error(`实时连接失败（HTTP ${res.status}）`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (alive) {
          const { value, done } = await reader.read();
          if (done) throw new Error('实时连接已断开');
          buffer += decoder.decode(value, { stream: true });
          let cut = buffer.indexOf('\n\n');
          while (cut !== -1) {
            const block = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            let payload = '';
            for (const line of block.split(/\r?\n/)) {
              if (line.startsWith('data:')) payload += line.slice(5).trim();
            }
            if (payload) {
              try {
                const body = JSON.parse(payload);
                if (body?.ok) {
                  retryDelay = 1000;
                  accept(body.data, true);
                }
              } catch { /* 忽略坏帧，等下一帧 */ }
            }
            cut = buffer.indexOf('\n\n');
          }
        }
      } catch (err) {
        if (!alive || err?.name === 'AbortError') return;
        failStream(err);
      } finally {
        if (alive) {
          retryTimer = window.setTimeout(() => { void openStream(); }, retryDelay);
          retryDelay = Math.min(retryDelay * 2, 10000);
        }
      }
    };
    void loadSnapshot();
    void openStream();
    const poll = window.setInterval(() => { void loadSnapshot(); }, SESSION_POLL_MS);
    return () => {
      alive = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      window.clearInterval(poll);
      snapshotController.abort();
      try { streamController?.abort(); } catch {}
    };
  }, [sessionId]);
  return state.sessionId === sessionId
    ? state
    : { sessionId, loading: true, data: null, error: '', live: false };
}

function SessionCostBadge({ ctx, sessionId }) {
  const scheme = useColorScheme(ctx);
  const state = useSessionEstimate(sessionId);
  const data = state.data;
  const cfg = moneyTheme(scheme);
  const moneyText = { color: cfg.color, WebkitTextFillColor: cfg.color };
  const subagentCount = Number(data?.subagentCount) || 0;
  const hasSubagents = subagentCount > 0;
  const [view, setView] = React.useState({ sessionId: '', mode: 'all' });
  // 无子代理的会话没有可切换状态，保持「估」；子代理再次出现时也回到默认「全」。
  React.useEffect(() => {
    if (!hasSubagents) {
      setView((prev) => (prev.sessionId === sessionId && prev.mode === 'all'
        ? prev
        : { sessionId, mode: 'all' }));
    }
  }, [hasSubagents, sessionId]);
  const currentMode = hasSubagents && view.sessionId === sessionId ? view.mode : 'all';
  const scope = !data
    ? null
    : !hasSubagents
      ? (data.all || data.self || data)
      : currentMode === 'self'
        ? (data.self || data)
        : currentMode === 'subagents'
          ? (data.subagents || EMPTY_COST_SCOPE)
          : (data.all || data);
  const label = hasSubagents ? COST_MODE_LABELS[currentMode] : '估';
  const value = state.loading && !data ? '读取中…' : sessionCostValue(scope);
  const unpriced = !!scope && scope.costKnown === false && (Number(scope.total) || 0) > 0;
  const scopeLine = !data
    ? ''
    : hasSubagents
      ? (currentMode === 'all'
        ? `范围：全（本会话 + ${subagentCount} 个子代理，含多层级）`
        : currentMode === 'self'
          ? `范围：本会话（不含 ${subagentCount} 个子代理）`
          : `范围：子代理（${subagentCount} 个子代理合计，含多层级，不含本会话）`)
      : '本会话实时费用估算（本地归档，不等于官方账单）';
  const title = !data
    ? (state.error ? `费用估算读取失败：${state.error}` : '正在读取本会话费用估算…')
    : [
      hasSubagents ? `会话实时费用估算 · 当前：${COST_MODE_LABELS[currentMode]}` : '本会话实时费用估算（本地归档，不等于官方账单）',
      scopeLine,
      hasSubagents ? '点击切换：全 → 本会话 → 子代理' : '无子代理；点击不切换',
      `输入命中 ${fmt(scope?.hit || 0)} · 未命中 ${fmt(scope?.miss || 0)} · 输出 ${fmt(scope?.out || 0)} tokens`,
      unpriced ? `含未定价模型 ${fmt(scope?.unpricedTokens || 0)} tokens，金额未计入` : '',
      `累计 ${fmt(scope?.calls || 0)} 次请求 · 更新 ${timeShort(data.generatedAt)}`,
      state.live ? '实时更新已连接' : '实时连接中断，正在自动重连（5 秒兜底刷新）',
    ].filter(Boolean).join('\n');
  const aria = `${scopeLine || '正在读取本会话费用估算'}；${value}${hasSubagents ? '；点击切换范围' : '；无子代理，点击不切换'}`;
  const onClick = () => {
    if (!hasSubagents) return;
    setView((prev) => {
      const from = prev.sessionId === sessionId ? prev.mode : 'all';
      return { sessionId, mode: nextCostMode(from) };
    });
  };
  return h('button', {
    type: 'button',
    className: 'cc-topcost',
    'data-live': state.live ? '1' : '0',
    'data-has-subagents': hasSubagents ? '1' : '0',
    'data-scope': hasSubagents ? currentMode : 'estimate',
    title,
    'aria-label': aria,
    style: { '--cc-accent': cfg.color },
    onClick,
  },
  h('span', { className: 'cc-topcost-label' }, label),
  h('span', { className: 'cc-topcost-value', style: moneyText }, value));
}

function Panel({ ctx, inRightbar = false }) {
  const scheme = useColorScheme(ctx);
  const [range, setRange] = React.useState(() => readSavedRange(typeof window === 'undefined' ? null : window.localStorage));
  const [state, setState] = React.useState({ loading: true, data: null, error: '' });
  const [editing, setEditing] = React.useState(null);
  const rangeTouched = React.useRef(false);
  const skipFirstPersist = React.useRef(true);
  const rangeRef = React.useRef(range);
  rangeRef.current = range;
  const loadSeq = React.useRef(0);
  // 启动时读服务端偏好（跨 DSH 重启/换端口仍记得）；用户已手动切换则不覆盖
  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(PREFS_URL);
        const body = await res.json();
        const saved = body?.ok ? body?.data?.range : null;
        if (alive && !rangeTouched.current && saved && RANGE_IDS.has(saved) && saved !== range) setRange(saved);
      } catch { /* 读不到就用本地值 */ }
    })();
    return () => { alive = false; };
  }, []);
  // 首次挂载不回写（避免把服务端已有偏好冲掉）；之后每次切换 localStorage + 服务端各存一份
  React.useEffect(() => {
    if (skipFirstPersist.current) { skipFirstPersist.current = false; return; }
    try { window.localStorage.setItem(RANGE_KEY, range); } catch { /* 隐私模式等忽略 */ }
    try {
      void fetch(PREFS_URL, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ range }),
      }).catch(() => {});
    } catch { /* fetch 不可用时只留本地 */ }
  }, [range]);
  const load = React.useCallback(async (nextRange) => {
    const seq = ++loadSeq.current;
    try {
      const res = await fetch(USAGE_URL, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ range: nextRange }),
      });
      const body = await res.json();
      if (!body?.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
      if (seq !== loadSeq.current || nextRange !== rangeRef.current) return;
      setState({ loading: false, data: body.data, error: '' });
    } catch (err) {
      if (seq !== loadSeq.current) return;
      setState((prev) => ({ ...prev, loading: false, error: String(err?.message || err) }));
    }
  }, []);
  const saveAlias = React.useCallback(async (provider, value) => {
    setEditing(null);
    try {
      const res = await fetch('/api/context-cost/alias', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider, alias: String(value || '').trim() }),
      });
      const body = await res.json();
      if (!body?.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
      await load(range);
    } catch (err) {
      setState((prev) => ({ ...prev, error: `改名失败：${err?.message || err}` }));
    }
  }, [load, range]);
  // 隐藏 / 恢复某个渠道：写 prefs.json 的 hiddenProviders（隐藏后在面板底部点「恢复」）
  const changeHidden = React.useCallback(async (provider, hide) => {
    const current = (state.data?.hiddenProviders || []).filter((p) => p !== DEFAULT_HIDDEN_PROVIDER);
    const next = hide
      ? (current.includes(provider) ? current : [...current, provider])
      : current.filter((p) => p !== provider);
    try {
      const res = await fetch(PREFS_URL, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hiddenProviders: next }),
      });
      const body = await res.json();
      if (!body?.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
      await load(range);
    } catch (err) {
      setState((prev) => ({ ...prev, error: `隐藏渠道失败：${err?.message || err}` }));
    }
  }, [state.data, load, range]);
  React.useEffect(() => { void load(range); }, [load, range]);
  React.useEffect(() => {
    const timer = window.setInterval(() => { void load(range); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load, range]);
  // 小标是 SSE 即时更新；面板也要在 usage 事件到达时重取当前范围，而不是只等 10s 轮询。
  React.useEffect(() => {
    let alive = true;
    let controller = null;
    let retryTimer = null;
    let retryDelay = 1000;
    let flushTimer = null;
    const scheduleRefresh = () => {
      if (!alive || flushTimer !== null) return;
      flushTimer = window.setTimeout(() => {
        flushTimer = null;
        if (alive) void load(rangeRef.current);
      }, 350);
    };
    const openStream = async () => {
      if (!alive) return;
      controller = new AbortController();
      try {
        const res = await fetch(USAGE_STREAM_URL, {
          signal: controller.signal,
          cache: 'no-store',
          headers: { accept: 'text/event-stream' },
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (alive) {
          const { value, done } = await reader.read();
          if (done) throw new Error('usage stream ended');
          buffer += decoder.decode(value, { stream: true });
          let cut = buffer.indexOf('\n\n');
          while (cut !== -1) {
            const block = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            let payload = '';
            for (const line of block.split(/\r?\n/)) {
              if (line.startsWith('data:')) payload += line.slice(5).trim();
            }
            if (payload) {
              try {
                const body = JSON.parse(payload);
                if (body?.ok) {
                  retryDelay = 1000;
                  if (body.event === 'usage') scheduleRefresh();
                }
              } catch { /* 忽略坏帧，等下一帧 */ }
            }
            cut = buffer.indexOf('\n\n');
          }
        }
      } catch (err) {
        if (!alive || err?.name === 'AbortError') return;
      } finally {
        if (alive) {
          retryTimer = window.setTimeout(() => { void openStream(); }, retryDelay);
          retryDelay = Math.min(retryDelay * 2, 10000);
        }
      }
    };
    void openStream();
    return () => {
      alive = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      try { controller?.abort(); } catch {}
    };
  }, [load]);
  const data = state.data;
  const channels = data?.channels || [];
  const totals = data?.totals || { hit: 0, miss: 0, out: 0, total: 0, cost: 0, peak: 0, off: 0, sessions: 0 };
  const moneyCfg = moneyTheme(scheme);
  const moneyText = { color: moneyCfg.color, WebkitTextFillColor: moneyCfg.color };
  // 范围边界（服务端回显）：本月/上月这类自然月口径，显式标出起止日免得和滚动窗口混淆
  const rangeText = range !== 'all' && data?.range === range && data.rangeFrom
    ? ` · 范围 ${String(data.rangeFrom).slice(5)}~${String(data.rangeTo).slice(5)}`
    : '';
  // 宿主版本：刷新页面只换 client，host 的 index.js 不重载时新筛选会被旧宿主按近 7 天算
  const hostVersion = data?.hostVersion || '';
  const hostStale = !!data && hostVersion !== PANEL_VERSION;
  const rootStyle = {
    '--cc-money': moneyCfg.color,
    '--cc-money-soft': moneyCfg.soft,
    '--cc-money-line': moneyCfg.line,
    '--cc-accent': moneyCfg.color,
  };
  return h('div', { className: `cc-root cc-scheme-${scheme} ${inRightbar ? 'cc-right' : ''}`.trim(), style: rootStyle },
    h('div', { className: 'cc-head' },
      h('h1', { className: 'cc-title' }, '费用统计'),
      RANGES.map(([id, label]) => h('button', {
        key: id, className: 'cc-btn', 'data-active': range === id ? '1' : '0',
        onClick: () => { rangeTouched.current = true; setRange(id); },
      }, label)),
      h('span', { className: 'cc-sub' }, (state.loading ? '读取中…' : `更新 ${data ? timeShort(data.generatedAt) : '—'} · 扫描 ${data?.scanned ?? 0} 个会话`) + rangeText),
      h('button', { className: 'cc-btn', onClick: () => { void load(range); } }, '刷新'),
      inRightbar ? null : h('button', {
        className: 'cc-btn',
        onClick: () => { try { ctx?.get?.('sidebarRight')?.openTab(RIGHT_KIND); } catch { /* 不可用 */ } },
      }, '在右侧打开')),
    state.error ? h('div', { className: 'cc-warn' }, `读取失败：${state.error}`) : null,
    hostStale
      ? h('div', { className: 'cc-warn' }, `宿主侧插件${hostVersion ? `还是 v${hostVersion}` : '是旧版（无版本标记）'}，与页面 v${PANEL_VERSION} 不一致：「昨天/本月/上月」会按近 7 天算，重启 DSH 后生效。`)
      : null,
    h('div', { className: 'cc-kpis' },
      h('div', { className: 'cc-kpi cc-kpi--cost' }, h('b', { style: moneyText }, money(totals.cost)), h('span', null, '估算费用（峰 + 谷）')),
      h('div', { className: 'cc-kpi' }, h('b', { title: fmt(totals.total) }, fmtCompact(totals.total)), h('span', null, '合计 tokens（命中+未命中+输出）')),
      h('div', { className: 'cc-kpi' }, h('b', null, `${money(totals.peak)} / ${money(totals.off)}`), h('span', null, '峰 / 谷')),
      h('div', { className: 'cc-kpi' }, h('b', null, String(totals.sessions)), h('span', null, '涉及会话数（同一会话多渠道只计一次）'))),
    h('div', { className: 'cc-card' },
      h('div', { className: 'cc-tablewrap' },
        h('table', { className: 'cc-table' },
          h('thead', null, h('tr', null,
            h('th', null, '渠道 provider'),
            h('th', { className: 'num' }, '会话'),
            h('th', { className: 'num', title: TOKEN_UNIT_HINT }, '输入·命中'),
            h('th', { className: 'num', title: TOKEN_UNIT_HINT }, '输入·未命中'),
            h('th', { className: 'num', title: TOKEN_UNIT_HINT }, '输出'),
            h('th', { className: 'num', title: TOKEN_UNIT_HINT }, '合计 tokens'),
            h('th', { className: 'num' }, '费用（峰/谷）'),
            h('th', { className: 'num' }, '最近活动'))),
          h('tbody', null,
            channels.length === 0
              ? h('tr', null, h('td', { colSpan: 8, className: 'cc-empty' }, '这个时间范围内还没有用量记录'))
              : channels.map((c) => h('tr', { key: c.provider },
                h('td', { className: 'cc-provider' },
                  h('div', { className: 'cc-chan' },
                    editing && editing.provider === c.provider
                      ? h('input', {
                        className: 'cc-edit',
                        autoFocus: true,
                        value: editing.value,
                        onChange: (e) => setEditing({ provider: c.provider, value: e.target.value }),
                        onKeyDown: (e) => {
                          if (e.key === 'Enter') void saveAlias(c.provider, editing.value);
                          else if (e.key === 'Escape') setEditing(null);
                        },
                        onBlur: () => void saveAlias(c.provider, editing.value),
                      })
                      : h('span', {
                        className: 'cc-name',
                        title: '点击改名（留空恢复原 provider 名）',
                        onClick: () => setEditing({ provider: c.provider, value: c.label || c.provider }),
                      }, c.label || c.provider),
                    editing && editing.provider === c.provider
                      ? null
                      : h('button', {
                        type: 'button',
                        className: 'cc-hidebtn',
                        title: '隐藏这个渠道（面板底部可恢复）',
                        onClick: () => void changeHidden(c.provider, true),
                      }, '隐藏')),
                  h('small', null, Object.keys(c.models || {}).join('、') || '—')),
                h('td', { className: 'num', 'data-label': '会话' }, String(c.sessions)),
                h('td', { className: 'num', 'data-label': '输入·命中', title: fmt(c.hit) }, fmtCompact(c.hit)),
                h('td', { className: 'num', 'data-label': '输入·未命中', title: fmt(c.miss) }, fmtCompact(c.miss)),
                h('td', { className: 'num', 'data-label': '输出', title: fmt(c.out) }, fmtCompact(c.out)),
                h('td', { className: 'num', 'data-label': '合计 tokens', title: fmt(c.total) }, fmtCompact(c.total)),
                h('td', { className: 'num', 'data-label': '费用（峰/谷）' },
                  h('div', { className: 'cc-money' },
                    h('span', { className: 'cc-cost', style: moneyText }, money(c.cost)),
                    h('small', { className: 'cc-sub' }, `${money(c.peak.cost)} / ${money(c.off.cost)}`),
                    c.costKnown ? null : h('small', { className: 'cc-warn' }, '含未定价模型'))),
                h('td', { className: 'num', 'data-label': '最近活动' }, timeShort(c.lastAt))))),
          h('tfoot', null, h('tr', null,
            h('td', { className: 'cc-sum' }, '合计'),
            h('td', { className: 'num cc-sum', 'data-label': '会话' }, String(totals.sessions)),
            h('td', { className: 'num cc-sum', 'data-label': '输入·命中', title: fmt(totals.hit) }, fmtCompact(totals.hit)),
            h('td', { className: 'num cc-sum', 'data-label': '输入·未命中', title: fmt(totals.miss) }, fmtCompact(totals.miss)),
            h('td', { className: 'num cc-sum', 'data-label': '输出', title: fmt(totals.out) }, fmtCompact(totals.out)),
            h('td', { className: 'num cc-sum', 'data-label': '合计 tokens', title: fmt(totals.total) }, fmtCompact(totals.total)),
            h('td', { className: 'num cc-sum', 'data-label': '费用（峰/谷）' }, h('span', { className: 'cc-cost', style: moneyText }, money(totals.cost))),
            h('td', null, '')))))),
    h('div', { className: 'cc-note' },
      data?.billing?.used
        ? `费用与 token 来源：官方账单 CSV（${data.billing.costFile || '—'}），已覆盖 ${data.billing.days.length} 天；渠道占比按本地会话日志拆分。`
        : '费用：本地归档估算（未启用账单 CSV；需要精确对账时设 CONTEXT_COST_BILLING_DIR 指向导出目录）。',
      data?.hiddenChannels ? ` 已隐藏 ${data.hiddenChannels} 个渠道。` : '',
      h('br'),
      data?.peakWindow || '',
      h('br'),
      data?.priceNote || '',
      h('br'),
      'token 数按 K（千）/ M（百万）/ B（十亿）自适应显示，悬停数值可看精确值。',
      h('br'),
      '口径：会话里记录的是 provider（渠道）；同一 provider 多把 key 目前无法再区分。DeepSeek 法定节假日未单独扣除，按工作日近似。'),
    (data?.hiddenProviders || []).some((p) => p !== DEFAULT_HIDDEN_PROVIDER)
      ? h('div', { className: 'cc-hiddenrow' },
        h('span', null, '已隐藏渠道：'),
        (data.hiddenProviders || []).filter((p) => p !== DEFAULT_HIDDEN_PROVIDER).map((p) =>
          h('button', {
            key: p, type: 'button', className: 'cc-hiddenchip', title: '点击恢复显示',
            onClick: () => void changeHidden(p, false),
          }, `${p}（恢复）`)))
      : null,
    h('div', { className: 'cc-ver' }, `费用统计面板 v${PANEL_VERSION}${hostVersion ? ` · 宿主 v${hostVersion}` : ''}`),
  );
}

function Icon() {
  return h('svg', { width: '18', height: '18', viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
    h('path', { d: 'M4 19V5M4 19h16M8 15v-4M12 15V8M16 15v-6', stroke: 'currentColor', strokeWidth: '1.8', strokeLinecap: 'round', strokeLinejoin: 'round' }));
}

    function apply(ctx) {
      ensureCss();
      ctx.effect(() => {
        const dispose = ctx.sidebarRightTabs.register({
          id: RIGHT_ID,
          kind: RIGHT_KIND,
          title: () => '费用统计',
          guide: [{
            id: 'context-cost-panel',
            order: 35,
            title: () => '费用统计',
            description: () => '按渠道统计 token 与费用',
          }],
        });
        return () => { try { dispose(); } catch { /* already disposed */ } };
      });
      ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab', key: RIGHT_ID,
      }, (props) => h(Panel, { ...props, ctx, inRightbar: true })));
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: () => '费用统计',
      }, () => h(Icon)));
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main', key: PANEL_ID,
      }, (props) => h(Panel, { ...props, ctx })));
      ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities', id: 'context-cost-session', order: 5,
        label: () => '本会话估算',
      }, (props) => h(SessionCostBadge, { ...props, ctx })));
    }

    return { name: 'dsh-cost-lens', inject: ['slots', 'sidebarRightTabs'], apply };
  },
});
