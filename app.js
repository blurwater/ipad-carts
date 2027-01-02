// 各車 iPad 電量查詢頁（由監控站 scripts\publish_carts.py 每 30 分鐘產生並上傳）
// 公開的只有車號、槽位、電量、回報／連線時間與狀態；要處理、沒回報、AC2 這些判斷照監控站 scripts\fetch_jamf.py 算好的 flags。
// 「使用率」分頁（教育部使用率）也是用這些資料在手機上算的，沒有另外公開資料。
// 2026-12-03 起本機監控站網頁併入這一頁：列印巡車單、複製要處理清單、已檢查打勾、使用率的今天／本週／本月都搬過來；
// 巡車單是每車一張，給資訊小志工帶去教室：上面有給老師看的說明，單子留給老師，要處理的 iPad 帶回資訊組。
// 要多公開資料的（電量變化圖、平板全名）不放上來；iPad 側邊欄面板 2026-12-03 起停用，目前沒有地方看這兩項。
// 2026-12-03 版面改成 iPad 的系統畫面（照 iPad「設定」App）：
// - 不用側邊欄（12/3 管理員要求取消）：電腦、iPad 跟手機一樣一頁一頁，首頁是全部充電車（手機是清單、寬螢幕是圓環方塊），點進去看那台車，左上角返回。
// - 全校與每台車的摘要用 iPad「電池」小工具的圓環；點格子在寬螢幕跳出指著那一格的小視窗，手機從下面滑出。
// 保管老師與地點放在 Firebase，要用 Google 登入（學校帳號）才讀得到；規則在 scripts\firebase\firestore.rules。
(() => {
  'use strict';
  const CART = document.body.dataset.cart || '';
  const ROOT = document.body.dataset.root || './';
  const $ = (s) => document.querySelector(s);
  const REFRESH_MS = 5 * 60 * 1000; // 頁面開著時每 5 分鐘重讀一次
  const LATE_MIN = 70; // 監控電腦每 30 分鐘更新，超過 70 分鐘就提醒可能延遲
  // 監控電腦每 30 分鐘去 Jamf 讀一次，但 iPad 要自己回報才有新電量（常常好幾小時才一次）。
  // 超過 OLD_H 小時沒回報的格子變淡，小視窗寫「可能不是現在的電量」（12/4 管理員：不要讓老師以為 30 分鐘就更新）
  const OLD_H = 4;
  const SHELF = 16; // 實體充電車：上層 1–16 號、下層 17–32 號
  const FLAG = {
    critical: { t: '電量危險', k: 'crit' },
    persist: { t: '連續低電量', k: 'crit' },
    night: { t: '半夜沒充飽', k: 'night' },
    low: { t: '電量偏低', k: 'low' },
    stale: { t: '很久沒回報', k: 'stale' },
    offline: { t: '沒連線', k: 'stale' }, // 12/15：上次回報時在充電，之後沒連線；舊電量不算危險（fetch_jamf.py 算好）
  };
  const PROBLEM = ['critical', 'persist', 'night', 'low']; // 也是嚴重程度的排序
  // 車子頁面的 QR 碼（給老師用手機掃描存起來）
  const QR_LIB = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
  const QR_SRI = 'sha512-ZDSPMa/JM1D+7kdg2x3BsruQ6T/JpJo3jWDWkCZsP+5yVyp1KfESqLI+7RqB5k24F7p2cV7i2YHh/890y6P6Sw==';
  const PAGE_URL = new URL('./', location.href).href; // 不管是 /L/ 還是 /L/index.html，QR 碼都指到 /L/
  // Google 登入（Firebase）：第一次按登入、或之前登入過，才載入登入程式
  const FB_BASE = 'https://www.gstatic.com/firebasejs/12.0.0/';
  const LOGIN_KEY = 'ipadCartsLogin';
  const IN_APP = /\bLine\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(navigator.userAgent);
  // 寬螢幕（iPad、電腦）：左邊側邊欄＋右邊內容，點格子跳出小視窗；窄螢幕（手機）：一頁一頁點進去，詳細從下面滑出
  const WIDE = window.matchMedia('(min-width: 720px)'); // 要跟 style.css 的 720px 一致
  const NAV_H = 64; // 最上面一排按鈕的高度：小視窗不要蓋到它
  // 單色圖示（顏色跟著文字）
  const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;
  const ICON = {
    back: svg('<path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
    qr: svg('<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'
      + '<path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM14 17.5h2.5V20H14zM17.5 14H20v2.5h-2.5z" fill="currentColor"/>'),
    sync: svg('<path d="M19.5 10.5A7.8 7.8 0 0 0 5.6 7M4.5 13.5A7.8 7.8 0 0 0 18.4 17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'
      + '<path d="M5 3.5V7.5h4M19 20.5v-4h-4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'),
    print: svg('<path d="M7 9V4h10v5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'
      + '<rect x="3.5" y="9" width="17" height="8" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/>'
      + '<path d="M7 14h10v6H7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'),
    copy: svg('<rect x="8" y="8" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/>'
      + '<path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="2"/>'),
    lock: svg('<rect x="5" y="10.5" width="14" height="10" rx="2.5" fill="currentColor"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" stroke-width="2.2"/>'),
    batt: svg('<rect x="2.5" y="7" width="17" height="10" rx="2.6" fill="none" stroke="currentColor" stroke-width="2"/>'
      + '<rect x="5" y="9.5" width="9" height="5" rx="1.2" fill="currentColor"/><path d="M21.5 10.5v3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
    hand: svg('<path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V11m0-1.5a1.5 1.5 0 0 1 3 0V11m0-.5a1.5 1.5 0 0 1 3 0v4.5a6 6 0 0 1-6 6h-.6a6 6 0 0 1-4.6-2.2L4.6 15.6a1.5 1.5 0 0 1 2.3-1.9L9 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'),
    chart: svg('<path d="M5 20v-8M12 20V5M19 20v-6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>'),
    grid: svg('<rect x="4" y="4" width="7" height="7" rx="2" fill="currentColor"/><rect x="13" y="4" width="7" height="7" rx="2" fill="currentColor"/>'
      + '<rect x="4" y="13" width="7" height="7" rx="2" fill="currentColor"/><rect x="13" y="13" width="7" height="7" rx="2" fill="currentColor"/>'),
    person: svg('<circle cx="12" cy="8.5" r="4" fill="currentColor"/><path d="M4.5 20c.8-4 3.9-6 7.5-6s6.7 2 7.5 6z" fill="currentColor"/>'),
    close: svg('<path d="M7 7l10 10M17 7L7 17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>'),
    moon: svg('<path d="M20 14.6A8.2 8.2 0 0 1 9.4 4a8.2 8.2 0 1 0 10.6 10.6z" fill="currentColor"/>'),
    sun: svg('<circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
  };
  // 深色／淺色：預設淺色（不跟系統），按右上角的月亮／太陽切換，記在這台裝置；page.html 開頭會先套上，免得閃一下白
  const THEME_KEY = 'ipadCartsTheme'; // 要跟 page.html 開頭那段一致
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  const themeBtn = () => `<button type="button" class="glass icon" data-act="theme" aria-label="深色模式" aria-pressed="${isDark()}" title="${
    isDark() ? '改成淺色' : '改成深色'}">${isDark() ? ICON.sun : ICON.moon}</button>`;
  function setTheme(dark) {
    if (dark) document.documentElement.dataset.theme = 'dark';
    else delete document.documentElement.dataset.theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : '#f2f2f7');
    try { if (dark) localStorage.setItem(THEME_KEY, 'dark'); else localStorage.removeItem(THEME_KEY); } catch { /* 無痕模式等 */ }
    // 按鈕原地換圖示，不重畫整頁（鍵盤焦點留在按鈕上）
    document.querySelectorAll('[data-act="theme"]').forEach((b) => {
      b.setAttribute('aria-pressed', String(dark));
      b.title = dark ? '改成淺色' : '改成深色';
      b.innerHTML = dark ? ICON.sun : ICON.moon;
    });
  }
  // 清單右邊的「›」
  const CHEV = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  let fb = null;
  let fbLoading = null;
  let auth = { state: 'out', email: '', msg: '' }; // out｜busy｜in（不是學校帳號會直接回到 out 並寫 msg）
  let priv = null; // 登入後才有：{ A: { keeper, place }, … }
  // 管理員登入後才有：上課使用試辦「今天有沒有拿來上課」{ date, minDrop, carts: { K: { K01: { n, drop } } } }
  // 存在 Firebase 的 private/classUse，安全規則只讓管理員讀；其他帳號讀不到就不顯示
  let cls = null;
  // 管理員登入後才有：實際使用率（估計）{ from, fromText, minDrop, d: { K01: { u: [天], s: [天] } } }
  // 存在 Firebase 的 private/realUse（scripts\publish_real_use.py 算好上傳），安全規則只讓管理員讀；其他帳號讀不到就只顯示 KPI
  let real = null;
  // 登入的老師才有：這一車「請這車回報電量」的狀態 { requestedAt, ackAt, doneAt, sent, result }（毫秒時間）；別人是 null
  let refr = null;
  let refrTimer = 0;
  let qrSvg = null;
  let qrLoading = null;
  let data = null;
  let list = [];
  let picked = null;
  // 分頁（12/11 管理員訂三大分頁）：batt 電量｜usage KPI 使用（教育部算法）｜real 實際使用（只有管理員看得到）；
  // 後兩個再分今天／本週／本月／本學期。都記在網址（#usage、#usage-month、#real-week…），不記在手機裡：
  // 下次打開還是先看電量，分享連結會停在同一個地方
  const HASH_RE = /^#(usage|real)(?:-(today|week|month))?$/;
  const fromHash = () => { const m = HASH_RE.exec(location.hash); return m ? { v: m[1], p: m[2] || 'term' } : { v: 'batt', p: 'term' }; };
  let view = fromHash().v;
  // 打開 #real 網址但實際使用率還沒讀到：之前登入過的管理員正在恢復登入時先記著，讀到後切回「實際使用」（null＝還沒判斷）
  let wantReal = null;
  let uPeriod = fromHash().p;
  const DONE_KEY = 'ipadCarts.done.v1'; // 「已檢查」打勾，只存在這支手機（或這台電腦）的瀏覽器
  let done = loadDone();
  let toastTimer = 0;
  let pop = null; // 點格子跳出的小視窗（第一次用到才建立）
  let popTimer = 0;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 小工具的標題：最後的「（…）」整段一起換到下一行，不要從括號中間斷開（手機上「（教育部，115 學年第 1 學期）」會斷成「…學／期）」）
  const titleHtml = (t) => esc(t).replace(/（[^（）]*）$/, '<span class="keep">$&</span>');
  const th = () => data.thresholds || { low: 50, critical: 20, staleHours: 72 };
  const isStale = (d) => d.flags.includes('stale');
  const isOld = (d) => !isStale(d) && !!d.reportedAt && Date.now() - Date.parse(d.reportedAt) > OLD_H * 3600e3;
  // 沒回報、管理描述檔又過期：Jamf 的遠端指令到不了，只能返廠用 AC2 重置（描述檔恢復後監控站會自動拿掉 ac2）
  const needAc2 = (d) => isStale(d) && d.flags.includes('ac2');
  // 沒回報、但最近有連上 Jamf：平板有開機、有網路，只是電量資料沒更新（不用叫老師去開機，請資訊組處理）
  const linked = (d) => isStale(d) && !needAc2(d) && Boolean(d.contactAt)
    && Date.now() - Date.parse(d.contactAt) < (th().staleHours || 72) * 3600000;
  // 上次回報時正在充電、之後就沒連線：現在多半已經充飽，不能拿舊電量說「電量危險」，要檢查的是 Wi-Fi
  // 監控電腦判斷成沒連線時會拿掉 critical／low，所以「電量低、卻沒有低電量標記」也是這種（萬一 offline 沒帶到公開資料）
  const isOffline = (d) => !isStale(d) && (d.flags.includes('offline')
    || (d.battery != null && d.battery < th().low && !d.flags.some((f) => PROBLEM.includes(f))));
  const isProblem = (d) => !isStale(d) && d.flags.some((f) => PROBLEM.includes(f));
  const rank = (d) => Math.min(...d.flags.map((f) => PROBLEM.indexOf(f)).filter((i) => i >= 0));
  const level = (d) => {
    if (isStale(d) || isOffline(d) || d.battery == null) return 'stale';
    if (d.battery < th().critical) return 'crit';
    if (d.battery < th().low) return 'low';
    return 'ok';
  };
  const pad = (n) => String(n).padStart(2, '0');
  // 格子上的編號：有槽位寫 01～32；散裝寫代號（R11）；名稱不符的寫 ?1、?2（renderCart 先編好 lbl）
  const no = (d) => d.lbl ?? (d.slot != null ? pad(d.slot) : d.code || '—');
  const name = (d) => (d.slot != null ? `${pad(d.slot)} 號` : d.code || `名稱不符的平板（${no(d)}）`) + (d.teacher ? '（老師機）' : '');
  const tileText = (c) => c.tile || c.key; // 「其他」那一頁的方塊寫「其他」，不寫 X
  const pageTitle = (c) => (c.tile ? `${c.label}電量` : `${c.label} iPad 電量`);
  // 車子頁面的大標題跟著分頁換：電量 → 「E 車 iPad 電量」、使用率 → 「E 車 iPad 使用率」（QR 碼卡片仍用電量的標題）
  const viewTitle = (c) => {
    const w = view === 'usage' ? 'KPI 使用率' : view === 'real' ? '實際使用率' : '';
    return w ? (c.tile ? `${c.label}${w}` : `${c.label} iPad ${w}`) : pageTitle(c);
  };
  const cartName = (c) => (c.tile ? c.label : `${c.key} 車`);
  const staleDays = () => Math.round((th().staleHours || 72) / 24);
  const info = (c) => (priv && priv[c.key]) || null; // 登入後才有的保管老師（已遮中間字）與地點
  const who = (c) => { const i = info(c); return i ? [i.keeper, i.place].filter(Boolean).join('・') : ''; };

  // ── 教育部使用率（教育部 MDM 網站「載具使用情形」） ───────────────
  // 算法只寫在這裡（側邊欄面板 2026-12-03 起停用，監控站網頁同一天併入這一頁）；每週一對照教育部數字的排程用同樣算法。
  // 教育部：一天裡有連上管理系統就算那天有用；學期（8/1–1/31、2/1–7/31）裡至少有一天有用的台數 ÷ 總台數。
  // 這裡用「最後連線」和「最後回報」比較新的那個，在期間開始（台灣時間 0 點）以後就算有用；今天、本週、本月是追進度用，算法一樣。
  // 不要改成只看回報時間：教育部看的是連線，只看回報會少算很多台。
  const useTh = () => data.moeUsage?.threshold ?? 90; // 目標使用率（%）
  const DAY_MS = 86400000;
  const TW_MS = 8 * 3600000; // 台灣時間 UTC+8
  // 12/12 管理員：「假日不算使用率」→ 週六日、國定假日的「今天」那格是灰色、寫「假日」、點不下去（本週、本月、本學期照常）。
  // 國定假日跟 config.json 的 holidays 一樣（那份給實際使用率、白天回報用），加減日期兩邊一起改。
  const HOLIDAYS = new Set(['2026-12-25', '2027-01-01']); // 115 年行憲紀念日、116 年元旦
  const offDay = (ms) => { const t = new Date(ms + TW_MS); return t.getUTCDay() === 0 || t.getUTCDay() === 6 || HOLIDAYS.has(t.toISOString().slice(0, 10)); };
  // 期間都從資料時間往回算（學校電腦沒開、資料沒更新時，「今天」才不會算錯）
  function periods() {
    const now = Date.parse(data.generatedAt) || Date.now();
    const t = new Date(now + TW_MS);
    const y = t.getUTCFullYear();
    const m = t.getUTCMonth() + 1;
    const day0 = Date.UTC(y, m - 1, t.getUTCDate()) - TW_MS;
    const week0 = day0 - ((t.getUTCDay() + 6) % 7) * DAY_MS; // 週一起
    const month0 = Date.UTC(y, m - 1, 1) - TW_MS;
    const [ty, tm] = m >= 8 ? [y, 8] : m === 1 ? [y - 1, 8] : [y, 2];
    const term0 = Date.UTC(ty, tm - 1, 1) - TW_MS;
    const md = (ms) => { const x = new Date(ms + TW_MS); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}`; };
    return [
      { key: 'today', label: '今天', start: day0, word: '今天', span: '今天', off: offDay(now) },
      { key: 'week', label: '本週', start: week0, word: '這週', span: `這週（${md(week0)} 週一起）` },
      { key: 'month', label: '本月', start: month0, word: '這個月', span: `這個月（${md(month0)} 起）` },
      { key: 'term', label: '本學期', start: term0, word: '這學期', span: `這學期（${ty}/${tm}/1 起）`,
        name: tm === 8 ? `${ty - 1911} 學年第 1 學期` : `${ty - 1912} 學年第 2 學期`, from: `${ty}/${tm}/1` },
    ];
  }
  // 假日沒有「今天」：網址或之前選的是今天，就改看本週
  const curPeriod = () => { const ps = periods(); return ps.find((p) => p.key === uPeriod && !p.off) || ps[uPeriod === 'today' ? 1 : 3]; };
  const lastSeen = (d) => Math.max(Date.parse(d.contactAt || '') || 0, Date.parse(d.reportedAt || '') || 0) || null;
  const usedSince = (d, start) => (lastSeen(d) ?? -Infinity) >= start;
  function usage(devs, start) {
    const unused = devs.filter((d) => !usedSince(d, start));
    const n = devs.length;
    const used = n - unused.length;
    return { n, used, pct: n ? (used / n) * 100 : 0, unused, ac2: unused.filter(needAc2).length };
  }
  const short = (u) => Math.max(0, Math.ceil((u.n * useTh()) / 100) - u.used); // 還差幾台才到目標
  const pctText = (u) => `${Math.round(u.pct)}%`;
  const useTone = (u) => (u.pct < useTh() ? 'crit' : 'ok'); // 低於目標是紅色
  const periodName = (p) => (p.key === 'term' ? p.name : p.label);
  // ── 實際使用率（估計，只有管理員登入後才有 real）──────────────
  // 2026-12-11 管理員要求「分成 KPI 使用率跟真實使用率」，同一天訂分頁名稱「實際使用」：KPI（教育部）只要連上管理系統就算，
  // 放在車上開著、按「請這車回報電量」都會算進去；實際使用率看電量：兩次回報之間掉的電扣掉放著也會掉的量（整車沒充電時跟同車比），
  // 多掉的累計 minDrop% 以上，才算那天真的拿出去用（判斷寫在 scripts\publish_real_use.py）。
  // 每台：u＝真的拿出去用的上學日、s＝白天（7:30–18:00）有回報、看得到的上學日，都是從 real.from 起算第幾天。
  const realOf = (d) => (real && d.code && real.d[d.code]) || null;
  const realIdx = (start) => Math.ceil((start - real.from) / DAY_MS);
  // yes 真的有用｜conn 只有連線（白天有回報、沒看到掉電）｜dark 看不出來（只在晚上回報）｜off 沒連線（KPI 也沒算到）
  // ac2 要返廠重置 AC2：電量資料進不來，12/12 管理員說 H、Q 車「AC 後再算」→ 重置好前先不算（分母也不算），重置好、開始回報就自動算回去
  function realState(d, p) {
    const r = realOf(d);
    const k = realIdx(p.start);
    if (r && r.u.some((x) => x >= k)) return 'yes';
    if (needAc2(d)) return 'ac2';
    if (!usedSince(d, p.start)) return 'off';
    return r && r.s.some((x) => x >= k) ? 'conn' : 'dark';
  }
  function realUsage(devs, p) {
    const c = { yes: 0, conn: 0, dark: 0, off: 0, ac2: 0 };
    for (const d of devs) c[realState(d, p)] += 1;
    const n = devs.length - c.ac2; // 要 AC2 的先不算
    return { n, ...c, pct: n ? (c.yes / n) * 100 : 0 };
  }
  const realPct = (r) => (r.n ? `${Math.round(r.pct)}%` : '—'); // 整車都要 AC2 就寫「—」
  const realDay = (x) => { const t = new Date(real.from + x * DAY_MS + TW_MS); return `${t.getUTCMonth() + 1}/${t.getUTCDate()}`; };
  const hashOf = () => (view === 'batt' ? '' : `#${view}${uPeriod === 'term' ? '' : `-${uPeriod}`}`);
  const home = () => `${ROOT}${hashOf()}`; // 回全部充電車時留在同一個分頁、同一段期間
  const cartUrl = (c) => `${ROOT}${encodeURIComponent(c.key)}/${hashOf()}`;

  function ago(iso) {
    if (!iso) return '從未回報';
    const m = Math.max(0, (Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return '剛剛';
    if (m < 60) return `${Math.round(m)} 分鐘前`;
    if (m < 60 * 24) return `${Math.round(m / 60)} 小時前`;
    const d = Math.round(m / 1440);
    if (d < 60) return `${d} 天前`;
    return d < 365 ? `${Math.round(d / 30)} 個月前` : `${Math.floor(d / 365)} 年多前`;
  }
  const yearOf = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'Asia/Taipei', year: 'numeric' });
  function when(iso) {
    if (!iso) return '—';
    const opt = { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false };
    if (yearOf(iso) !== yearOf(Date.now())) opt.year = 'numeric'; // 不是今年的才加年份，例：2025/3/31 10:34
    return new Date(iso).toLocaleString('zh-TW', opt);
  }
  const ym = (iso) => (iso ? new Date(iso).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric' }) : '—');
  // 沒回報的格子不顯示舊電量，改顯示多久沒回報（100 天以上寫「很久」）
  function staleAge(d) {
    if (!d.reportedAt) return '—';
    const days = Math.floor((Date.now() - Date.parse(d.reportedAt)) / 86400000);
    return days < 100 ? `${days}天` : '很久';
  }
  // wait：沒連線（上次回報時在充電），不算要處理也不算正常
  // 一台車的狀態：bad 有要處理的｜dead 整車沒回報｜mostly 超過一半沒回報｜ok 正常
  // 沒回報的再分三種：ac2 要返廠重置 AC2｜linked 最近有連線｜其他是很久沒連上
  function cartStat(c) {
    const total = c.devices.length;
    const bad = c.devices.filter(isProblem).length;
    const stale = c.devices.filter(isStale).length;
    const link = c.devices.filter(linked).length;
    const ac2 = c.devices.filter(needAc2).length;
    const fresh = total - stale;
    const wait = c.devices.filter(isOffline).length;
    const last = c.devices.reduce((m, d) => (d.reportedAt && d.reportedAt > m ? d.reportedAt : m), '');
    const mode = bad ? 'bad' : !fresh ? 'dead' : stale > fresh ? 'mostly' : 'ok';
    return { total, bad, stale, linked: link, ac2, fresh, wait, ok: fresh - bad - wait, last, mode };
  }
  // 一台車在清單、圓環上的說法：main 主要狀態｜sub 補充｜tone 顏色（crit 紅、ok 綠、ac2 紫紅、stale 灰）
  const TILE_MAIN = { dead: '整車沒回報', mostly: '大多沒回報', ok: '正常' };
  function cartLook(c, s) {
    // 整車沒回報：一半以上要 AC2 就直接寫要返廠重置；一半以上有連線，表示不是沒開機，而是電量資料沒更新
    const main = s.mode === 'bad' ? `${s.bad} 台要處理` : s.mode === 'dead' && s.ac2 * 2 >= s.total ? '返廠重置 AC2'
      : s.mode === 'dead' && s.linked * 2 >= s.total ? '電量沒更新'
        : s.mode === 'dead' && c.loose ? '全部沒回報' : TILE_MAIN[s.mode];
    const sub = s.ac2 ? `${s.ac2} 台要 AC2`
      : s.mode === 'dead' ? (s.linked ? `${s.linked} 台有連線` : `最後回報 ${ym(s.last)}`)
        : s.mode === 'mostly' ? `${s.stale}／${s.total} 台沒回報` : [s.wait && `${s.wait} 台沒連線`, s.stale && `${s.stale} 台沒回報`].filter(Boolean).join('、');
    const tone = s.mode === 'bad' ? 'crit' : s.mode === 'ok' ? 'ok' : s.ac2 * 2 >= s.total ? 'ac2' : 'stale';
    return { main, sub, tone };
  }
  // 沒回報的平板怎麼處理：描述檔過期的返廠重置 AC2，有連線的請資訊組處理，很久沒連上的才請老師開機連網
  const AC2_FIX = '管理描述檔已過期，遠端救不回來，請返廠重置 AC2（交給資訊組用 Apple Configurator 重新設定）。';
  const LINKED_FIX = '不用再去開機；如果螢幕停在密碼、設定或「更新完成」畫面，解鎖、按完就會恢復，其餘請資訊組在 Jamf 處理。';
  const OFFLINE_FIX = '請把平板開機、連上學校 Wi-Fi，回報後這裡就會更新。';
  function advice(d) {
    if (d.slot == null && !d.code) {
      return `這台平板的名稱不符命名規則，看不出是哪一台車的。請資訊組到 Jamf 找出這台並改名。${isStale(d) ? `它也超過 ${staleDays()} 天沒回報。` : ''}`;
    }
    if (needAc2(d)) return `這台平板的${AC2_FIX}`;
    if (linked(d)) return `${ago(d.contactAt)}有連上網路，表示平板有開機，只是電量資料停在${ago(d.reportedAt)}。${LINKED_FIX}`;
    if (isStale(d)) return `超過 ${staleDays()} 天沒回報，也很久沒連上網路，看不到現在的電量。請找到這台平板，開機並連上 Wi-Fi。`;
    if (isOffline(d)) return `上次 ${d.battery}%，當時在充電；之後沒連線，請檢查 Wi-Fi。連上學校網路後，這裡就會更新成現在的電量。`;
    if (d.flags.includes('night')) return '半夜在車上卻沒充飽：充電線可能沒插緊或壞了，換一條線試試。';
    if (d.flags.includes('persist')) return `連續兩次都低於 ${th().low}% 而且沒回升，表示沒在充電，請檢查充電線。`;
    if (d.flags.includes('critical')) return '電量很低，下一堂課可能撐不住。請確認充電線有插好（螢幕會出現閃電符號）。';
    if (d.flags.includes('low')) return '剛下課放回車上是正常的；放回好幾個小時還偏低，請檢查充電線。';
    return '電量正常 👍';
  }
  const tags = (d) => d.flags.filter((f) => FLAG[f] && (f === 'stale' || !isStale(d)))
    .map((f) => (f === 'stale' && needAc2(d) ? '<span class="tag t-ac2">請返廠重置 AC2</span>'
      : f === 'stale' && linked(d) ? '<span class="tag t-link">有連線，電量沒更新</span>'
        : `<span class="tag t-${FLAG[f].k}">${FLAG[f].t}</span>`)).join('');

  // ── iPad「電池」小工具的圓環 ─────────────────────────────
  // parts：[[台數, 顏色名稱], …] 從 12 點鐘方向順時針畫一圈（顏色名稱對應 style.css 的 --ok、--crit…）
  // total 不給就是各段加總；target 是目標刻度（%，使用率用）
  const RING_R = 15.9155; // 圓周剛好 100，虛線長度直接用百分比
  function ring(parts, { size = 56, center = '', total, target = null, label = '' } = {}) {
    const sum = total ?? parts.reduce((n, [v]) => n + v, 0);
    const segs = parts.filter(([v]) => v > 0);
    const gap = segs.length > 1 ? 1.6 : 0; // 段與段之間留一點縫
    let at = 0;
    const arcs = sum ? segs.map(([v, c]) => {
      const len = (v / sum) * 100;
      const d = Math.max(0.1, len - gap);
      const round = segs.length === 1 && len < 99.5 ? ' stroke-linecap="round"' : '';
      const s = `<circle cx="18" cy="18" r="${RING_R}" stroke="var(--${c})" stroke-dasharray="${d.toFixed(2)} ${(100 - d).toFixed(2)}" stroke-dashoffset="${(-(at + gap / 2)).toFixed(2)}"${round}/>`;
      at += len;
      return s;
    }).join('') : '';
    let tick = '';
    if (target != null) {
      const a = (target / 100) * 2 * Math.PI - Math.PI / 2;
      const pt = (r) => `${(18 + r * Math.cos(a)).toFixed(2)} ${(18 + r * Math.sin(a)).toFixed(2)}`;
      tick = `<path class="ring-tick" d="M${pt(12.6)}L${pt(19.4)}"/>`;
    }
    const role = label ? ` role="img" aria-label="${esc(label)}"` : ' aria-hidden="true"';
    return `<span class="ring" style="--size:${size}px"${role}><svg viewBox="0 0 36 36" aria-hidden="true" focusable="false"><g transform="rotate(-90 18 18)"><circle class="ring-track" cx="18" cy="18" r="${
      RING_R}"/>${arcs}</g>${tick}</svg>${center ? `<span class="ring-c" aria-hidden="true">${center}</span>` : ''}</span>`;
  }
  // 電量圓環的分段：正常（綠）、要處理（紅）、要 AC2（紫紅）、有連線但電量沒更新（藍）、很久沒連上（灰）
  const segsOf = (s) => [[s.ok, 'ok'], [s.bad, 'crit'], [s.ac2, 'ac2'], [s.linked, 'tint'], [s.stale - s.linked - s.ac2 + (s.wait || 0), 'stale']];
  // 清單左邊的彩色方塊（像「設定」App 的圖示），寫車號
  const ico = (c, tone, cls = '') => `<span class="ico t-${tone}${tileText(c).length > 1 ? ' wide' : ''}${cls}" aria-hidden="true">${esc(tileText(c))}</span>`;

  function stamp() {
    const min = (Date.now() - Date.parse(data.generatedAt)) / 60000;
    const late = min > LATE_MIN;
    // 分成兩段，手機上只在兩段之間換行
    return `<p class="stamp${late ? ' late' : ''}"><span class="nw">${late ? '⚠ ' : ''}資料時間 ${when(data.generatedAt)}（${ago(data.generatedAt)}）</span>・<span>${
      late ? '可能延遲：學校的監控電腦沒開機時不會更新' : '每 30 分鐘抓一次，電量以每台 iPad 最後回報為準'}</span></p>`;
  }
  // 登入卡片（像「設定」App 最上面的帳號）：寬螢幕在側邊欄，手機在內容最上面
  function authHtml() {
    if (!data.login) return '';
    if (auth.state === 'busy') {
      return `<div class="card account"><span class="avatar" aria-hidden="true">${ICON.person}</span><span class="acc-main"><b>登入中…</b></span></div>`;
    }
    if (auth.state === 'in') {
      const first = esc((auth.email || '?').trim().charAt(0).toUpperCase());
      return `<div class="card account in"><span class="avatar on" aria-hidden="true">${first}</span><span class="acc-main"><b>${esc(auth.email)}</b><small>${
        priv && !Object.keys(priv).length ? '已登入（名單還沒上傳）' : '已登入，看得到保管老師與地點'}</small></span>
        <button type="button" class="btn-plain" data-act="logout">登出</button></div>`;
    }
    return `<div class="acc-wrap"><button type="button" class="card account out" data-act="login"><span class="avatar" aria-hidden="true">${ICON.person}</span>
      <span class="acc-main"><b>用學校 Google 帳號登入</b><small>登入後可看保管老師與地點，沒有管理車的老師也可向其借用</small></span>${CHEV}</button>${
      auth.msg ? `<p class="acc-msg">${esc(auth.msg)}</p>` : ''}${
      IN_APP ? '<p class="acc-msg">LINE、Facebook 等 App 裡開的網頁不能用 Google 登入，請點右上角選「用瀏覽器開啟」（Safari 或 Chrome）。</p>' : ''}</div>`;
  }
  const legend = () => `<div class="legend" aria-label="顏色說明">
    <span><i class="lv-ok"></i>${th().low}% 以上</span><span><i class="lv-low"></i>低於 ${th().low}%</span>
    <span><i class="lv-crit"></i>低於 ${th().critical}%</span><span><i class="nt"></i>半夜沒充飽</span>
    <span><i class="lv-ok old"></i>淡色：超過 ${OLD_H} 小時沒回報，可能不是現在的電量</span>
    <span><i class="lv-stale"></i>${staleDays()} 天以上沒回報（格子寫幾天沒回報）</span>
    <span><i class="lv-stale"></i>離線：沒連上 Wi-Fi，看不到現在的電量</span>
    <span><i class="lv-stale linked"></i>連線：有開機連網，只是電量沒更新</span>
    <span><i class="lv-stale ac2"></i>AC2：管理描述檔過期，請返廠重置 AC2</span></div>`;
  const useLegend = (p) => `<div class="legend" aria-label="格子說明">
    <span><i class="u-yes"></i>✓：${p.word}有用</span><span><i class="u-no"></i>未：${p.word}還沒連上過</span>
    <span><i class="u-no ac2"></i>AC2：要返廠重置 AC2 才算得到</span></div>`;
  const realLegend = (p) => `<div class="legend" aria-label="格子說明">
    <span><i class="u-yes"></i>✓：${p.word}真的有用（掉電比放著快）</span><span><i class="u-conn"></i>連：只有連線（KPI 有算，沒看到掉電）</span>
    <span><i class="u-dark"></i>?：只在晚上回報，看不出來</span><span><i class="u-no"></i>未：${p.word}沒連線</span>
    <span><i class="u-no ac2"></i>AC2：要返廠重置 AC2，重置好前先不算</span></div>`;
  // 分段控制：電量｜使用率（使用率上直接寫幾 %，低於目標是紅字）
  // 「實際使用」只有管理員看得到（12/11 管理員）：讀得到實際使用率才能點；其他人照樣看到這一格，但是灰色、寫「（只限管理員）」、點不下去
  const tabList = () => (real ? ['batt', 'usage', 'real'] : ['batt', 'usage']); // 左右鍵切換時跳過灰色那一格
  function tabsHtml(u, devs) {
    const r = real ? realUsage(devs, curPeriod()) : null;
    const tab = (v, icon, label, badge = '') => `<button type="button" role="tab" class="view-tab" id="tab-${v}" data-view="${v}" aria-selected="${
      view === v}" tabindex="${view === v ? 0 : -1}">${icon}<span>${label}</span>${badge}</button>`;
    // 灰色那一格不放 data-view，點了不會切換
    const locked = `<button type="button" role="tab" class="view-tab locked" id="tab-real" aria-selected="false" aria-disabled="true" disabled title="只限管理員登入後才能看">${
      ICON.hand}<span>實際使用</span><small>（只限管理員）</small></button>`;
    return `<nav class="seg view-tabs three" role="tablist" aria-label="切換電量、KPI 使用率、實際使用率">${
      tab('batt', ICON.batt, '電量')}${tab('usage', ICON.chart, 'KPI 使用', `<b class="v-${useTone(u)}">${pctText(u)}</b>`)}${
      real ? tab('real', ICON.hand, '實際使用', r ? `<b class="v-tint">${realPct(r)}</b>` : '') : locked}</nav>`;
  }
  // 使用率的期間：今天／本週／本月／本學期，每格寫這段期間的使用率（低於目標是紅字）
  // 假日的「今天」：灰色、寫「假日」，沒有 data-period，點了不會切換
  const offBtn = (p) => `<button type="button" class="period off" disabled aria-disabled="true" title="假日不算使用率"><span>${p.label}</span><b>假日</b></button>`;
  function periodsHtml(devs) {
    const cur = curPeriod();
    return `<div class="seg periods" role="group" aria-label="選擇期間">${periods().map((p) => {
      if (p.off) return offBtn(p);
      const u = usage(devs, p.start);
      return `<button type="button" class="period" data-period="${p.key}" aria-pressed="${p.key === cur.key}"><span>${
        p.label}</span><b class="v-${useTone(u)}">${pctText(u)}</b></button>`;
    }).join('')}</div>`;
  }
  // 實際使用分頁的期間：每格寫這段期間的實際使用率（沒有教育部目標，一律藍字）
  function realPeriodsHtml(devs) {
    const cur = curPeriod();
    return `<div class="seg periods" role="group" aria-label="選擇期間">${periods().map((p) => (p.off ? offBtn(p) : `<button type="button" class="period" data-period="${
      p.key}" aria-pressed="${p.key === cur.key}"><span>${p.label}</span><b class="v-tint">${realPct(realUsage(devs, p))}</b></button>`)).join('')}</div>`;
  }
  const howHtml = () => {
    const t = periods()[3];
    return `<p class="sec-foot how">怎麼算：照教育部 MDM 網站「載具使用情形」的算法，平板在一段期間裡有任何一天連上學校的管理系統（開機、連上 Wi-Fi 就會），就算這台有用；有用的台數 ÷ 總台數就是使用率。教育部看的是一整個學期（8/1–1/31 或 2/1–7/31），目標是 ${
      useTh()}%；今天、本週、本月是讓你追進度用的；假日（週六日、國定假日）不算「今天」的使用率，那格是灰色。現在是 ${esc(t.name)}，從 ${t.from} 起算。教育部每週日更新一次，這裡跟著電量每 30 分鐘更新，兩邊可能差幾台。</p>`;
  };
  // 資訊組工具：列印巡車單、複製要處理清單（首頁是全部充電車，車子頁面只有這台車）
  const toolsHtml = () => `<section class="grp" aria-label="資訊組工具"><ul class="list acts">${refrRow()}
    <li><button type="button" class="row act" data-act="print"><span class="ico t-tint" aria-hidden="true">${ICON.print}</span><span class="row-main"><span class="row-title">列印巡車單</span><span class="row-sub">${CART ? '每車一張：說明給老師看、單子留給老師、iPad 帶回資訊組' : '每車一張，只印有 iPad 要帶回資訊組的車'}</span></span></button></li>
    <li><button type="button" class="row act" data-act="copy"><span class="ico t-tint" aria-hidden="true">${ICON.copy}</span><span class="row-main"><span class="row-title">複製要處理清單</span><span class="row-sub">可以貼到 LINE；打勾已檢查的不列</span></span></button></li></ul></section>`;
  const sumLine = (label, text, cls) => `<p class="sum-line ${cls}"><b>${label}</b>${text}</p>`;

  // ── 最上面一排（導覽列）與大標題 ───────────────────────────
  // 左：返回全部充電車；中：往下捲後才出現的小標題；右：深色／淺色切換、QR 碼
  // 首頁大標題左邊的 LOGO：一隻手摸摸 iPad 的頭（12/3 管理員選的 App 圖示版，原圖在監控站的 LOGO 資料夾）
  // 直接內嵌成 data URI，不用多一個檔案要上傳
  const LOGO = 'data:image/webp;base64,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';

  function navHtml({ title, back = false, qr = false }) {
    return `<nav class="navbar" aria-label="頁面按鈕"><div class="nav-l">
        ${back ? `<a class="glass back" href="${home()}">${ICON.back}<span>充電車</span></a>` : ''}</div>
      <div class="nav-t" aria-hidden="true">${esc(title)}</div>
      <div class="nav-r">${themeBtn()}${qr ? `<button type="button" class="glass" id="qr" data-act="qr" aria-label="顯示這台車的 QR 碼，用手機掃描存起來">${ICON.qr}<span>QR 碼</span></button>` : ''}</div></nav>`;
  }

  // ── 摘要小工具（電量／使用率）──────────────────────────────
  // t：{ total, ok, bad, stale, ac2, linked }（cartStat 或全校加總）
  function battWidget(t, title, lines = '') {
    const why = [t.ac2 && `<i class="d-ac2"></i>AC2 ${t.ac2}`, t.linked && `<i class="d-tint"></i>有連線 ${t.linked}`].filter(Boolean).join('　');
    return `<section class="card widget" aria-label="${esc(title)}"><h2 class="w-title">${titleHtml(title)}</h2>
      <div class="w-top">${ring(segsOf(t), { size: 104, center: `<b>${t.total}</b><small>台</small>`,
        label: `共 ${t.total} 台：正常 ${t.ok} 台、要處理 ${t.bad} 台、沒回報 ${t.stale} 台${t.wait ? `、沒連線 ${t.wait} 台` : ''}` })}
        <ul class="w-stats">
          <li class="s-crit"><i></i><span>要處理</span><b>${t.bad}</b></li>
          <li class="s-stale"><i></i><span>沒回報</span><b>${t.stale}</b>${why ? `<small>${why}</small>` : ''}</li>${t.wait ? `
          <li class="s-stale"><i></i><span>沒連線</span><b>${t.wait}</b></li>` : ''}
          <li class="s-ok"><i></i><span>正常</span><b>${t.ok}</b></li></ul></div>${lines ? `<div class="w-lines">${lines}</div>` : ''}</section>`;
  }
  // 使用率：綠／紅的那一段是有用的台數，灰色是還沒算到；黑色刻度是目標（例：90%）
  function useWidget(u, p, title, lines = '') {
    const target = useTh();
    const need = short(u);
    const tone = useTone(u);
    return `<section class="card widget" aria-label="${esc(title)}"><h2 class="w-title">${titleHtml(title)}</h2>
      <div class="w-top">${ring([[u.used, tone]], { total: u.n, size: 104, target, center: `<b class="v-${tone}">${pctText(u)}</b><small>${esc(p.label)}</small>`,
        label: `${p.label}使用率 ${pctText(u)}，目標 ${target}%` })}
        <ul class="w-stats">
          <li class="s-${tone}"><i></i><span>${p.word}有用</span><b>${u.used}</b></li>
          <li class="s-track"><i></i><span>還沒算到</span><b>${u.unused.length}</b>${u.ac2 ? `<small>其中 ${u.ac2} 台要返廠重置 AC2</small>` : ''}</li>
          <li class="s-goal"><i></i><span>目標 ${target}%</span><b class="v-${need ? 'crit' : 'ok'}">${need ? `差 ${need} 台` : '已達到'}</b></li></ul></div>${
      lines ? `<div class="w-lines">${lines}</div>` : ''}</section>`;
  }

  // 實際使用率：綠＝真的有用、橘＝只有連線（KPI 有算、沒看到掉電）、灰＝看不出來；沒有教育部目標，不畫刻度
  function realWidget(r, p, title, lines = '') {
    return `<section class="card widget" aria-label="${esc(title)}"><h2 class="w-title">${titleHtml(title)}</h2>
      <div class="w-top">${ring([[r.yes, 'ok'], [r.conn, 'low'], [r.dark, 'stale']], { total: r.n, size: 104, center: `<b>${realPct(r)}</b><small>${esc(p.label)}</small>`,
        label: `${p.label}實際使用率 ${realPct(r)}：真的有用 ${r.yes} 台、只有連線 ${r.conn} 台、看不出來 ${r.dark} 台、沒連線 ${r.off} 台${
          r.ac2 ? `；要返廠重置 AC2 的 ${r.ac2} 台先不算` : ''}` })}
        <ul class="w-stats">
          <li class="s-ok"><i></i><span>真的有用</span><b>${r.yes}</b></li>
          <li class="s-low"><i></i><span>只有連線</span><b>${r.conn}</b><small>白天有回報，沒看到掉電</small></li>
          <li class="s-stale"><i></i><span>看不出來</span><b>${r.dark}</b><small>只在晚上回報</small></li>
          <li class="s-track"><i></i><span>沒連線</span><b>${r.off}</b></li>${r.ac2 ? `
          <li class="s-ac2"><i></i><span>先不算</span><b>${r.ac2}</b><small>要返廠重置 AC2，重置好再算</small></li>` : ''}</ul></div>${lines ? `<div class="w-lines">${lines}</div>` : ''}</section>`;
  }
  const realHow = (p) => `<p class="sec-foot how">怎麼算（估計，只有管理員看得到）：KPI 使用率只要平板連上管理系統就算，放在車上開著、按「請這車回報電量」都會算進去；實際使用率改看電量：上學日（週一～五，國定假日不算）7:30–18:00（含放學後）兩次回報之間掉的電，先扣掉平板放著也會掉的量（每小時約 0.6%）；整車一起慢慢掉（忘了插電）時再跟同車其他平板比，多掉的累計 ${
    real.minDrop}% 以上，才算那天真的拿出去用。上學日白天每 2 小時會請平板回報一次電量；只在晚上回報的看不出白天用過（格子寫「?」），所以只會少算、不太會多算。今天用的，通常要等平板下一次回報才看得出來。要返廠重置 AC2 的平板（格子寫「AC2」）電量資料進不來，重置好前先不算進實際使用率（分母也不算），重置好、開始回報後就會自動算進去；KPI 使用率照教育部算法，還是全部都算。${
    p.start < real.from ? `電量紀錄從 ${real.fromText} 起才有，${p.word}的實際使用率從那天算起。` : ''}</p>`;
  // 不是管理員就沒有「實際使用」：打開 #real 網址退回「KPI 使用」，網址也改成 #usage…（每次重畫前檢查）
  function guardReal() {
    if (view === 'real' && !real) {
      if (wantReal === null) wantReal = Boolean(data?.login) && remembered();
      view = 'usage';
      try { history.replaceState(null, '', hashOf()); } catch { /* 舊瀏覽器 */ }
    } else if (wantReal && real && view === 'usage') {
      view = 'real';
      try { history.replaceState(null, '', hashOf()); } catch { /* 舊瀏覽器 */ }
    }
    if (wantReal === null || real) wantReal = false;
  }

  // ── 充電車清單（側邊欄、手機首頁）與圓環小工具（寬螢幕首頁）──────────
  function cartVal(c) {
    if (view === 'usage') {
      const u = usage(c.devices, curPeriod().start);
      return { val: pctText(u), tone: useTone(u), sub: u.unused.length ? `${u.unused.length} 台還沒算到` : '全部有用', u };
    }
    if (view === 'real' && real) {
      const r = realUsage(c.devices, curPeriod());
      const dim = r.dark && r.dark * 2 > r.n - r.off;
      const sub = r.ac2 > r.n ? `${r.ac2} 台要 AC2，先不算` : dim ? '多半看不出來' : `${r.yes} 台真的有用`;
      return { val: realPct(r), tone: 'tint', sub, r };
    }
    const L = cartLook(c, cartStat(c));
    return { val: L.main, tone: L.tone, sub: L.sub };
  }
  function cartRows(cur) {
    return data.carts.map((c) => {
      const { val, tone } = cartVal(c);
      const w = who(c);
      const on = c.key === cur;
      return `<li><a class="row${on ? ' sel' : ''}" href="${cartUrl(c)}"${on ? ' aria-current="page"' : ''}>${ico(c, tone)}
        <span class="row-main"><span class="row-title">${esc(cartName(c))}</span>${w ? `<span class="row-sub">${esc(w)}</span>` : ''}</span>
        <span class="row-val v-${tone}">${val}</span>${CHEV}</a></li>`;
    }).join('');
  }
  function ringTile(c) {
    const { val, tone, sub, u, r: ru } = cartVal(c);
    const center = tileText(c).length > 1 ? `<span class="sm">${esc(tileText(c))}</span>` : esc(tileText(c));
    const r = u ? ring([[u.used, tone]], { total: u.n, target: useTh(), size: 64, center })
      : ru ? ring([[ru.yes, 'ok'], [ru.conn, 'low'], [ru.dark, 'stale']], { total: ru.n, size: 64, center })
        : ring(segsOf(cartStat(c)), { size: 64, center });
    const w = who(c);
    return `<a class="rtile t-${tone}" href="${cartUrl(c)}">${r}<span class="sr">${esc(cartName(c))}</span>
      <span class="rt-main v-${tone}">${val}</span><small>${sub || '&nbsp;'}</small>${w ? `<em>${esc(w)}</em>` : ''}</a>`;
  }
  // 手機首頁：一列一列（像「設定」App）；寬螢幕首頁：圓環方塊
  const cartsNav = (hint) => `<section class="grp only-narrow" aria-label="充電車"><h2 class="sec-h">充電車</h2><ul class="list carts">${cartRows('')}</ul>
      <p class="sec-foot">${hint}</p></section>
    <section class="grp only-wide" aria-label="各充電車"><h2 class="sec-h">各充電車</h2><nav class="rings" aria-label="充電車">${data.carts.map(ringTile).join('')}</nav>
      <p class="sec-foot">${hint}</p></section>`;

  // ── 全部充電車 ─────────────────────────────────────────
  function renderIndex() {
    const p = curPeriod();
    const devs = data.carts.flatMap((c) => c.devices);
    const all = usage(devs, p.start);
    // 標題與副標題（12/3 管理員訂）
    document.title = '校內 iPad 狀態檢視';
    const head = `${navHtml({ title: '校內 iPad 狀態檢視' })}<header class="hero hero-home"><img class="brand-logo" src="${LOGO}" alt="" width="64" height="64"><div class="hero-main"><h1>校內 iPad 狀態檢視</h1><p class="hero-sub">你今天關心你的 iPad 了嗎？</p>${stamp()}</div></header>
      <div>${authHtml()}</div>${tabsHtml(all, devs)}`;
    $('#app').innerHTML = head + (view === 'usage' ? indexUsageHtml(p, all, devs) : view === 'real' ? indexRealHtml(p, devs) : indexBattHtml());
  }
  function indexBattHtml() {
    const stats = data.carts.map((c) => ({ c, s: cartStat(c) }));
    const sum = (k) => stats.reduce((n, x) => n + x.s[k], 0);
    // 例：「A、G、R 車、不在車上的平板」
    const names = (f) => {
      const xs = stats.filter(f);
      const letters = xs.filter((x) => !x.c.tile).map((x) => esc(x.c.key));
      return [letters.length ? `${letters.join('、')} 車` : '', ...xs.filter((x) => x.c.tile).map((x) => esc(x.c.label))]
        .filter(Boolean).join('、');
    };
    const line = (label, text, cls) => (text ? sumLine(label, text, cls) : '');
    const cart = (x) => !x.c.loose; // 整車／大多沒回報只算實體充電車
    const t = { total: sum('total'), ok: sum('ok'), bad: sum('bad'), stale: sum('stale'), ac2: sum('ac2'), linked: sum('linked'), wait: sum('wait') };
    const lines = `${line('要處理：', names((x) => x.s.bad), 'l-bad')}${line('整車沒回報：', names((x) => cart(x) && x.s.mode === 'dead'), 'l-stale')}${
      line('大多沒回報：', names((x) => cart(x) && x.s.mode === 'mostly'), 'l-stale')}${
      t.wait ? line('沒連線：', `${t.wait} 台（${names((x) => x.s.wait)}），上次回報時在充電，請檢查 Wi-Fi`, 'l-stale') : ''}${
      t.ac2 ? line('請返廠重置 AC2：', `${t.ac2} 台（${names((x) => x.s.ac2)}），管理描述檔已過期，遠端救不回來`, 'l-ac2') : ''}${
      t.linked ? line('有連線但電量沒更新：', `${t.linked} 台（${names((x) => x.s.linked)}），不用去開機，請資訊組在 Jamf 處理`, 'l-link') : ''}`;
    return `${battWidget(t, '全校電量', lines)}
      ${cartsNav('點自己的充電車。車子頁面右上角有「QR 碼」按鈕，用手機掃描後加到書籤或主畫面，下次就能直接打開。')}
      ${toolsHtml()}`;
  }

  // 使用率分頁：全校摘要＋每台車的使用率（低於目標的紅色）
  function indexUsageHtml(p, all, devs) {
    const target = useTh();
    const stats = data.carts.map((c) => ({ c, u: usage(c.devices, p.start) }));
    const nm = (c) => (c.tile ? esc(c.label) : `${esc(c.key)} 車`);
    const low = stats.filter((x) => x.u.n && x.u.pct < target).sort((a, b) => a.u.pct - b.u.pct);
    const need = short(all);
    const lines = `${need ? sumLine(`要到 ${target}%：`, `還差 ${need} 台。把還沒算到的平板開機、連上學校 Wi-Fi，連上一次就會算進去`, 'l-bad')
      : sumLine(`已達 ${target}% 👍`, '', 'l-ok')}${
      low.length ? sumLine(`低於 ${target}%：`, low.map((x) => `${nm(x.c)} ${pctText(x.u)}`).join('、'), 'l-bad') : ''}${
      all.ac2 ? sumLine('要返廠重置 AC2 才算得到：', `${all.ac2} 台（${stats.filter((x) => x.u.ac2).map((x) => `${nm(x.c)} ${x.u.ac2} 台`).join('、')}）`, 'l-ac2') : ''}`;
    return `${periodsHtml(devs)}${useWidget(all, p, `全校 KPI 使用率（教育部，${periodName(p)}）`, lines)}
      ${cartsNav(`點充電車可以看每一台${p.word}有沒有算到使用。`)}${howHtml()}`;
  }
  // 實際使用分頁（只有管理員）：全校實際使用率＋每台車
  function indexRealHtml(p, devs) {
    if (!real) return '';
    const nm = (c) => (c.tile ? esc(c.label) : `${esc(c.key)} 車`);
    return `${realPeriodsHtml(devs)}${realWidget(realUsage(devs, p), p, `全校實際使用率（估計，${periodName(p)}）`, realIndexLines(p, nm))}
      ${cartsNav(`點充電車可以看每一台${p.word}有沒有真的拿出去用。`)}${realHow(p)}`;
  }
  // 首頁實際使用率下面：最少用的車（一般顏色，12/11 管理員說不要紅字）、看不太出來的車（一半以上只在晚上回報）
  function realIndexLines(p, nm) {
    // 不在車上的平板、資訊小志工（loose）不列；有連線的平板一半以上只在晚上回報的，算「看不太出來」
    const st = data.carts.filter((c) => !c.loose).map((c) => ({ c, r: realUsage(c.devices, p) })).filter((x) => x.r.n - x.r.off > 0 && x.r.ac2 <= x.r.n);
    const ac = data.carts.map((c) => ({ c, n: realUsage(c.devices, p).ac2 })).filter((x) => x.n).sort((a, b) => b.n - a.n);
    const lit = st.filter((x) => x.r.dark * 2 <= x.r.n - x.r.off).sort((a, b) => a.r.pct - b.r.pct);
    const dim = st.filter((x) => x.r.dark * 2 > x.r.n - x.r.off);
    return `${lit.length ? sumLine('最少用的車：', lit.slice(0, 6).map((x) => `${nm(x.c)} ${realPct(x.r)}`).join('、'), 'l-plain') : ''}${
      dim.length ? sumLine('看不太出來：', `${dim.map((x) => nm(x.c)).join('、')}（有連線的平板一半以上只在晚上回報，數字會偏低）`, 'l-stale') : ''}${
      ac.length ? sumLine('先不算：', `${ac.map((x) => `${nm(x.c)} ${x.n} 台`).join('、')}（要返廠重置 AC2，重置好會自動算進去）`, 'l-stale') : ''}${
      p.start < real.from ? sumLine('', `電量紀錄從 ${real.fromText} 起才有`, 'l-stale') : ''}`;
  }

  // ── 上課使用試辦（只有管理員登入後才有 cls）──────────────
  // 監控電腦在上學日上課時間每 2 小時請試辦車的平板回報電量；同一天白天各次回報之間累計掉電達門檻，算今天有拿來上課
  const twDay = (iso) => new Date(Date.parse(iso) + TW_MS).toISOString().slice(0, 10);
  const clsOf = (c) => (cls && cls.date === twDay(data.generatedAt) && cls.carts[c.key]) || null;
  const clsState = (m, d) => {
    const u = m[d.code] || { n: 0, drop: 0 };
    return { u, yes: u.drop >= cls.minDrop, enough: u.n >= 2 };
  };
  function clsStat(c, m) {
    const st = c.devices.map((d) => clsState(m, d));
    const yes = st.filter((s) => s.yes).length;
    const none = st.filter((s) => !s.yes && !s.enough).length;
    return { n: st.length, yes, none, no: st.length - yes - none };
  }
  function clsCell(x, m) {
    if (!x.d) return cell(x);
    const d = x.d;
    const { u, yes, enough } = clsState(m, d);
    const label = `${name(d)}：${yes ? `今天白天累計掉了 ${u.drop}%，算有拿來上課`
      : enough ? `今天白天只掉 ${u.drop}%，看起來沒拿出來用` : `今天白天只有 ${u.n} 筆電量，還不能判斷`}`;
    return `<div class="cell ${yes ? 'c-yes' : enough ? 'c-no' : 'c-none'}" role="img" aria-label="${esc(label)}" title="${esc(label)}">
      <span class="n">${esc(no(d))}${d.teacher ? '<em>師</em>' : ''}</span><span class="v">${yes ? '課' : enough ? '－' : '?'}</span></div>`;
  }
  const clsNote = () => `<p class="sec-foot">試辦，只有管理員看得到。上學日上課時間每 2 小時請這幾車的平板回報電量，同一天白天各次回報之間累計掉電達 ${cls.minDrop}% 就算有上課，中間回充電車充回來不會抵銷。早上第一輪之後才有資料，越晚越準；一直插著電使用、或關機沒連網的判斷不到。</p>`;
  const clsLegend = () => `<div class="legend" aria-label="上課格子說明"><span><i class="c-yes"></i>課：今天有上課</span><span><i class="c-no"></i>－：白天沒掉電</span><span><i class="c-none"></i>?：資料還不夠</span></div>`;
  function clsIndexHtml(nm) {
    const cl = data.carts.map((c) => ({ c, m: clsOf(c) })).filter((x) => x.m);
    if (!cl.length) return '';
    return `<section class="grp" aria-label="今天有沒有拿來上課"><h2 class="sec-h">🧪 今天有沒有拿來上課（試辦）</h2>
      <div class="card pad"><p class="sum-line l-ok">${cl.map(({ c, m }) => {
        const s = clsStat(c, m);
        return `<a href="${encodeURIComponent(c.key)}/#usage-today">${nm(c)}</a> <b>${s.yes}</b>/${s.n} 台有上課${s.none ? `（${s.none} 台資料還不夠）` : ''}`;
      }).join('・')}</p></div>${clsNote()}</section>`;
  }
  function clsCartHtml(c, m, grid) {
    const s = clsStat(c, m);
    return `<section class="grp"><h2 class="sec-h">🧪 今天有沒有拿來上課（試辦）</h2>
      <div class="chips"><span class="c-ok">今天有上課 <b>${s.yes}</b></span><span>白天沒掉電 <b>${s.no}</b></span><span class="c-stale">資料還不夠 <b>${s.none}</b></span></div>
      <div class="card grid-card">${grid}</div>${clsLegend()}${clsNote()}</section>`;
  }

  // ── 單一充電車 ─────────────────────────────────────────
  function shelfRows(devs) {
    if (!devs.some((d) => d.slot != null)) return null;
    const at = new Map();
    const extra = [];
    for (const d of devs) {
      if (d.slot != null && d.slot >= 1 && d.slot <= SHELF * 2 && !at.has(d.slot)) at.set(d.slot, d);
      else extra.push(d);
    }
    const row = (from) => Array.from({ length: SHELF }, (_, i) => ({ no: from + i, d: at.get(from + i) || null }));
    return { top: row(1), bottom: row(SHELF + 1), extra };
  }
  // 格子畫成直立的電池：底色由下往上填到電量，上面有電池頭
  function cell(x) {
    if (!x.d) return `<div class="cell vacant" title="${x.no} 號：目前沒有這台平板"><span class="n">${pad(x.no)}</span><span class="v">空</span></div>`;
    const d = x.d;
    const i = list.indexOf(d);
    const st = isStale(d);
    const ln = linked(d);
    const ac = needAc2(d);
    const wt = isOffline(d);
    const nt = !st && (d.flags.includes('night') || d.flags.includes('persist'));
    const label = ac ? `${name(d)}：管理描述檔已過期，請返廠重置 AC2`
      : ln ? `${name(d)}：${ago(d.contactAt)}有連上網路，但電量資料停在${ago(d.reportedAt)}`
        : wt ? `${name(d)}：沒連線，上次 ${d.battery}%（${ago(d.reportedAt)}），當時在充電，請檢查 Wi-Fi`
        : st ? `${name(d)}：${ago(d.reportedAt)}回報，沒有現在的電量` : `${name(d)}：${d.battery ?? '?'}%${isOld(d) ? `，${ago(d.reportedAt)}回報，可能不是現在的電量` : ''}`;
    return `<button type="button" class="cell lv-${level(d)}${isProblem(d) ? ' bad' : ''}${nt ? ' nt' : ''}${isOld(d) && !wt ? ' old' : ''}${ln ? ' linked' : ''}${ac ? ' ac2' : ''}${picked === i ? ' on' : ''}"
      style="--p:${st || wt ? 0 : d.battery ?? 0}" data-i="${i}" aria-label="${esc(label)}">
      <span class="n">${esc(no(d))}${d.teacher ? '<em>師</em>' : ''}</span><span class="v${st || wt ? ' age' : ''}">${ac ? 'AC2' : wt ? '離線' : ln ? '連線' : st ? staleAge(d) : d.battery ?? '?'}</span></button>`;
  }
  // 散裝或「其他」：沒有固定格子，照代號排；「其他」再依原本的組別分區（待盤點、名稱不符…）
  function looseShelves(c, devs, fn = cell) {
    const secs = new Map();
    for (const d of devs) {
      const k = d.sec || '';
      if (!secs.has(k)) secs.set(k, []);
      secs.get(k).push(d);
    }
    return [...secs].map(([label, ds]) => shelf(esc(label) || (c.loose ? '散裝（沒有固定格子，照代號排）' : '全部'),
      ds.map((d) => fn({ d })).join(''), ' extra')).join('');
  }
  const shelf = (label, cells, cls = '') => `<div class="shelf${cls}"><div class="shelf-lbl">${label}</div><div class="cells">${cells}</div></div>`;
  // 電量清單左邊的小電池（像狀態列的電池圖示）
  const batt = (d) => `<span class="batt" style="--p:${d.battery ?? 0}" aria-hidden="true"><i></i></span>`;

  // ── 電量紀錄折線圖（點格子後的小視窗裡）──────────────────────────
  // 資料在 Firebase 的 history/{車號}：｛代號：「分鐘:電量 分鐘:電量 …」｝（分鐘＝1970 年起算，監控電腦每 30 分鐘上傳）
  // iPad 有回報才有一個點；點和點中間隔超過 12 小時畫成灰色虛線（中間不知道發生什麼事）
  let hist = null; // null＝還沒載入；false＝讀不到（例如規則還沒開放）就整段不顯示；{}＝沒有資料
  let histAt = 0;
  let histBusy = false;
  let histDays = 3;
  const HIST_GAP = 12 * 3600e3;
  async function loadHist() {
    if (histBusy || !data.login?.projectId || !data.login?.apiKey || !CART) return;
    histBusy = true;
    try {
      const r = await fetch(`${fsUrl(`/history/${CART}`)}?key=${encodeURIComponent(data.login.apiKey)}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const f = (await r.json()).fields?.d?.mapValue?.fields || {};
      const out = {};
      for (const [code, v] of Object.entries(f)) {
        out[code] = String(v.stringValue || '').split(' ').map((s) => s.split(':').map(Number))
          .filter(([m, b]) => m > 0 && b >= 0).map(([m, b]) => [m * 60000, b]).sort((a, b) => a[0] - b[0]);
      }
      hist = out;
    } catch {
      hist = false;
    }
    histAt = Date.now();
    histBusy = false;
    if (pop && !pop.hidden && !pop.classList.contains('closing') && picked != null) { fillPick(pop); refit(); }
  }
  const tpe = (t, o) => new Date(t).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, ...o });
  const tpeHour = (t) => Number(tpe(t, { hour: 'numeric' })) % 24;
  // 台北時間那一天的 0 點（毫秒）
  const dayStart = (t) => { const s = tpe(t, { year: 'numeric', month: 'numeric', day: 'numeric' }).match(/\d+/g); return Date.UTC(+s[0], s[1] - 1, +s[2]) - 8 * 3600e3; };
  const md = (t) => `${tpe(t, { month: 'numeric', day: 'numeric' })}（${tpe(t, { weekday: 'narrow' })}）`;
  // 放在車上一整晚電量還往下掉（兩次回報跨過凌晨 3 點、間隔 36 小時內、掉 5% 以上）
  // t0～t1 跟上學日（週一～五，國定假日不算）7:30–18:00 重疊超過 30 分鐘：中間可能拿去用（含放學後，12/11 管理員訂），掉電不一定是充電有問題
  function overlapsSchool(t0, t1) {
    for (let d0 = dayStart(t0); d0 < t1; d0 += 864e5) {
      if (offDay(d0 + 4 * 3600e3)) continue; // d0 是台灣 0 點（UTC 前一天 16 點），加 4 小時＝台灣中午（offDay 會再加 8 小時）
      if (Math.min(t1, d0 + 18 * 3600e3) - Math.max(t0, d0 + 7.5 * 3600e3) > 30 * 60e3) return true;
    }
    return false;
  }
  function nightDrops(pts) {
    const out = [];
    for (let k = 1; k < pts.length; k++) {
      const [t0, b0] = pts[k - 1];
      const [t1, b1] = pts[k];
      if (t1 - t0 > 36 * 3600e3 || b1 > b0 - 5) continue;
      // 12/11：兩次回報中間有上課時間的不算（一天只回報一次時，白天拿去用、還沒充回來也會像「過夜掉電」）
      if (overlapsSchool(t0, t1)) continue;
      const three = dayStart(t1) + 3 * 3600e3;
      if (t0 < three && t1 > three) out.push({ t0, b0, t1, b1 });
    }
    return out;
  }
  function histChart(pts, days) {
    const W = 320; const H = 150; const L = 30; const R = 8; const T = 10; const B = 24;
    const now = Date.now();
    const start = days === 1 ? dayStart(now) : dayStart(now) - (days - 1) * 864e5;
    const end = days === 1 ? start + 864e5 : now;
    const x = (t) => L + ((t - start) / (end - start)) * (W - L - R);
    const y = (b) => T + (1 - b / 100) * (H - T - B);
    const n = (v) => v.toFixed(1);
    let g = '';
    // 晚上（18 點～隔天 6 點）塗淡色
    for (let d0 = dayStart(start) - 864e5; d0 < end; d0 += 864e5) {
      const a = Math.max(start, d0 + 18 * 3600e3);
      const b = Math.min(end, d0 + 30 * 3600e3);
      if (b > a) g += `<rect class="h-night" x="${n(x(a))}" y="${T}" width="${n(x(b) - x(a))}" height="${H - T - B}"/>`;
    }
    // 橫線：0、低電量門檻、100
    const low = th().low;
    g += [0, 100].map((b) => `<line class="h-grid" x1="${L}" x2="${W - R}" y1="${n(y(b))}" y2="${n(y(b))}"/><text class="h-ax" x="${L - 4}" y="${n(y(b) + 4)}" text-anchor="end">${b}%</text>`).join('');
    g += `<line class="h-low" x1="${L}" x2="${W - R}" y1="${n(y(low))}" y2="${n(y(low))}"/><text class="h-ax h-lowt" x="${L - 4}" y="${n(y(low) + 4)}" text-anchor="end">${low}%</text>`;
    // 直線與日期：今天看 6、12、18 點；3 天每天；14 天每 3 天
    if (days === 1) {
      for (const h of [6, 12, 18]) {
        const t = start + h * 3600e3;
        g += `<line class="h-day" x1="${n(x(t))}" x2="${n(x(t))}" y1="${T}" y2="${H - B}"/><text class="h-ax" x="${n(x(t))}" y="${H - 8}" text-anchor="middle">${h} 點</text>`;
      }
    } else {
      const step = days > 7 ? 3 : 1;
      for (let k = 0; k < days; k += 1) {
        const t = start + k * 864e5;
        if (k) g += `<line class="h-day" x1="${n(x(t))}" x2="${n(x(t))}" y1="${T}" y2="${H - B}"/>`;
        if ((days - 1 - k) % step === 0) {
          const cx = Math.min(W - R - 18, Math.max(L + 18, x(t + 432e5)));
          g += `<text class="h-ax" x="${n(cx)}" y="${H - 8}" text-anchor="middle">${k === days - 1 ? '今天' : esc(tpe(t, { month: 'numeric', day: 'numeric' }))}</text>`;
        }
      }
    }
    if (days !== 1 || now < end) g += `<line class="h-now" x1="${n(x(now))}" x2="${n(x(now))}" y1="${T}" y2="${H - B}"/>`;
    // 線：範圍外前一個點也拿來接線（線從左邊進來），超出範圍的部分裁掉
    const inR = pts.filter(([t]) => t >= start && t <= end);
    const prev = pts.filter(([t]) => t < start).pop();
    const seq = prev ? [prev, ...inR] : inR;
    const drops = new Set(nightDrops(pts).map((p) => p.t1));
    let lines = '';
    for (let k = 1; k < seq.length; k++) {
      const [t0, b0] = seq[k - 1];
      const [t1, b1] = seq[k];
      const cls = t1 - t0 > HIST_GAP ? (drops.has(t1) ? 'h-drop h-gap' : 'h-gap') : drops.has(t1) ? 'h-drop' : 'h-line';
      lines += `<line class="${cls}" x1="${n(x(t0))}" y1="${n(y(b0))}" x2="${n(x(t1))}" y2="${n(y(b1))}"/>`;
    }
    const dots = inR.map(([t, b]) => `<circle class="h-dot${b < low ? ' lo' : ''}" cx="${n(x(t))}" cy="${n(y(b))}" r="${inR.length > 40 ? 2 : 3}"><title>${esc(when(new Date(t).toISOString()))}　${b}%</title></circle>`).join('');
    return `<svg class="h-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${days === 1 ? '今天' : `最近 ${days} 天`}的電量紀錄，共 ${inR.length} 次回報${inR.length ? `，最後一次 ${inR[inR.length - 1][1]}%` : ''}`)}"><defs><clipPath id="h-clip"><rect x="${L}" y="0" width="${W - L - R}" height="${H}"/></clipPath></defs>${g}<g clip-path="url(#h-clip)">${lines}${dots}</g></svg>`;
  }
  function histHtml(d) {
    if (!CART || !data.login?.apiKey || hist === false) return '';
    if ((hist == null || Date.now() - histAt > 10 * 60e3) && !histBusy) setTimeout(loadHist, 0);
    const seg = `<div class="seg h-seg" role="group" aria-label="電量紀錄的範圍">${[[1, '今天'], [3, '3 天'], [14, '14 天']].map(([v, t]) =>
      `<button type="button" data-act="hist" data-days="${v}" aria-pressed="${histDays === v}">${t}</button>`).join('')}</div>`;
    const head = `<div class="h-head"><h3>電量紀錄</h3>${seg}</div>`;
    if (hist == null) return `<div class="hist">${head}<p class="h-skel" role="status">載入中…</p></div>`;
    const pts = hist[d.code] || [];
    if (!pts.length) return `<div class="hist">${head}<p class="h-note">最近 14 天沒有這台的電量紀錄。</p></div>`;
    const start = histDays === 1 ? dayStart(Date.now()) : dayStart(Date.now()) - (histDays - 1) * 864e5;
    const inR = pts.filter(([t]) => t >= start);
    const notes = [];
    const nd = nightDrops(pts);
    if (nd.length) {
      const p = nd[nd.length - 1];
      notes.push(`<p class="h-alert">📌 ${esc(md(p.t0))} ${esc(tpe(p.t0, { hour: '2-digit', minute: '2-digit' }))} ${p.b0}% → ${esc(md(p.t1))} ${esc(tpe(p.t1, { hour: '2-digit', minute: '2-digit' }))} ${p.b1}%：放在車上過夜電量還往下掉${
        nd.length > 1 ? `（14 天內有 ${nd.length} 次）` : ''}，可能充電線沒插好、線壞了或充電孔有問題。</p>`);
    }
    const lo = Math.min(...inR.map((p) => p[1]));
    const hi = Math.max(...inR.map((p) => p[1]));
    notes.push(`<p class="h-note">${inR.length
      ? `${histDays === 1 ? '今天' : `這 ${histDays} 天`}回報 ${inR.length} 次${inR.length > 1 ? `，最低 ${lo}%、最高 ${hi}%` : ''}。`
      : `${histDays === 1 ? '今天' : `這 ${histDays} 天`}還沒回報過，最後一次是 ${esc(when(new Date(pts[pts.length - 1][0]).toISOString()))}。`}iPad 連上網路回報時才會多一個點；淡色是晚上，灰色虛線表示中間超過 12 小時沒有回報。</p>`);
    return `<div class="hist">${head}${histChart(pts, histDays)}${notes.join('')}</div>`;
  }

  // 點格子後小視窗裡的內容
  function pickedHtml() {
    const d = list[picked];
    if (!d) return '';
    if (view === 'usage') return usePickHtml(d, curPeriod());
    if (view === 'real' && real) return realPickHtml(d, curPeriod());
    if (isStale(d)) {
      const ln = linked(d);
      const ac = needAc2(d);
      return `<div class="pick lv-stale${ac ? ' ac2' : ln ? ' linked' : ''}"><div class="pick-head"><b>${esc(name(d))}</b><span class="pct">${
        ac ? '要返廠重置' : ln ? '電量沒更新' : '沒回報'}</span></div>
        <p class="meta">${d.contactAt ? `最後連線 ${when(d.contactAt)}（${ago(d.contactAt)}）・` : ''}電量資料 ${when(d.reportedAt)}（${ago(d.reportedAt)}）${
          d.battery != null ? `，當時 ${d.battery}%` : ''}</p>
        <div class="tags">${tags(d)}</div><p>${esc(advice(d))}</p>${histHtml(d)}</div>`;
    }
    if (isOffline(d)) {
      return `<div class="pick lv-stale"><div class="pick-head"><b>${esc(name(d))}</b><span class="pct">沒連線</span></div>
        <p class="meta">最後回報 ${when(d.reportedAt)}（${ago(d.reportedAt)}）</p><p>${esc(advice(d))}</p>${histHtml(d)}</div>`;
    }
    return `<div class="pick lv-${level(d)}"><div class="pick-head"><b>${esc(name(d))}</b><span class="pct">${batt(d)}${d.battery ?? '?'}%</span></div>
      <p class="meta">${ago(d.reportedAt)}回報（${when(d.reportedAt)}）${isOld(d) ? '・<b class="old-note">可能不是現在的電量，iPad 回報後才會更新</b>' : ''}</p><div class="tags">${tags(d)}</div><p>${esc(advice(d))}</p>${histHtml(d)}</div>`;
  }

  // ── 使用率分頁的格子與說明 ─────────────────────────────
  // ✓ 這段期間有連上過（教育部算有用）｜未 還沒連上過｜AC2 管理描述檔過期，要返廠重置才連得上
  function useCell(x, p) {
    if (!x.d) return cell(x);
    const d = x.d;
    const i = list.indexOf(d);
    const ok = usedSince(d, p.start);
    const ac = !ok && needAc2(d);
    const label = `${name(d)}：${ok ? `${p.word}有用` : ac ? `${p.word}還沒算到，管理描述檔已過期，要返廠重置 AC2` : `${p.word}還沒算到，開機連上 Wi-Fi 就會算進去`}`;
    return `<button type="button" class="cell ${ok ? 'u-yes' : `u-no${ac ? ' ac2' : ''}`}${picked === i ? ' on' : ''}" data-i="${i}" aria-label="${esc(label)}">
      <span class="n">${esc(no(d))}${d.teacher ? '<em>師</em>' : ''}</span><span class="v">${ok ? '✓' : ac ? 'AC2' : '未'}</span></button>`;
  }
  function usePickHtml(d, p) {
    const ok = usedSince(d, p.start);
    const ac = !ok && needAc2(d);
    const ls = lastSeen(d);
    const seen = ls ? new Date(ls).toISOString() : '';
    const text = ok ? `${p.span}有連上過管理系統，教育部會算這台有用 👍`
      : ac ? `${p.span}沒連上過。這台的${AC2_FIX}重置好、連上網路後就會算進去。`
        : `${p.span}沒連上過，教育部還不會算它有用。請把平板開機、連上學校 Wi-Fi，連上一次就會算進去（教育部每週日更新）。`;
    return `<div class="pick ${ok ? 'u-yes' : ac ? 'ac2' : 'u-no'}"><div class="pick-head"><b>${esc(name(d))}</b><span class="pct">${
      ok ? '✓ 有用' : ac ? '要返廠重置' : '還沒算到'}</span></div>
      <p class="meta">最後連上 ${seen ? `${when(seen)}（${ago(seen)}）` : '—'}</p><p>${esc(text)}</p></div>`;
  }

  // ── 實際使用分頁的格子與說明（只有管理員）───────────────────
  // ✓ 真的有用｜連 只有連線（KPI 有算，沒看到掉電）｜? 只在晚上回報，看不出來｜未 沒連線｜AC2 要返廠重置
  const REAL_LOOK = {
    yes: ['u-yes', '✓', '✓ 真的有用'], conn: ['u-conn', '連', '只有連線'], dark: ['u-dark', '?', '看不出來'],
  };
  function realCell(x, p) {
    if (!x.d) return cell(x);
    const d = x.d;
    const i = list.indexOf(d);
    const rs = realState(d, p);
    const ac = rs === 'ac2';
    const L = REAL_LOOK[rs] || [`u-no${ac ? ' ac2' : ''}`, ac ? 'AC2' : '未', ac ? '要返廠重置 AC2' : '沒連線'];
    const say = { yes: `${p.word}真的有用（看到掉電比放著快）`, conn: `${p.word}只有連線，白天有回報但沒看到掉電`,
      dark: `${p.word}有連線，但只在晚上回報，看不出有沒有用` }[rs] || (ac ? '管理描述檔已過期，要返廠重置 AC2，重置好前先不算' : `${p.word}沒連線`);
    return `<button type="button" class="cell ${L[0]}${picked === i ? ' on' : ''}" data-i="${i}" aria-label="${esc(`${name(d)}：${say}`)}">
      <span class="n">${esc(no(d))}${d.teacher ? '<em>師</em>' : ''}</span><span class="v">${L[1]}</span></button>`;
  }
  // 點格子：這段期間真的拿出去用了哪幾天，下面接電量紀錄圖（看得到掉電、充回來）
  function realPickHtml(d, p) {
    const r = realOf(d);
    const k = realIdx(p.start);
    const days = r ? r.u.filter((x) => x >= k) : [];
    const all = r ? r.u : [];
    const rs = realState(d, p);
    const ac = rs === 'ac2';
    const L = REAL_LOOK[rs] || [ac ? 'ac2' : 'u-no', '', ac ? '要返廠重置' : '沒連線'];
    const text = rs === 'yes' ? `${p.span}真的拿出去用 ${days.length} 天（${days.slice(-5).map(realDay).join('、')}${days.length > 5 ? ' 等' : ''}）。`
      : rs === 'conn' ? `${p.span}白天有回報，但沒看到比放著更快的掉電，看起來沒拿出去用（KPI 還是會算有用）。`
        : rs === 'dark' ? `${p.span}只在晚上回報，白天用過、晚上充飽就看不出來。`
          : ac ? `電量資料進不來。這台的${AC2_FIX}重置好前先不算進實際使用率，重置好、開始回報後就會自動算進去。` : `${p.span}沒連線，看不出有沒有用。`;
    const last = rs !== 'yes' && all.length ? `最近一次看到真的用是 ${realDay(all[all.length - 1])}。` : '';
    return `<div class="pick ${L[0].split(' ')[0]}"><div class="pick-head"><b>${esc(name(d))}</b><span class="pct">${L[2]}</span></div>
      <p class="meta">最後回報 ${d.reportedAt ? `${when(d.reportedAt)}（${ago(d.reportedAt)}）` : '—'}</p><p>${esc(text + last)}</p>${histHtml(d)}</div>`;
  }
  function cartRealHtml(c, p, grid, rows) {
    if (!real) return '';
    const r = realUsage(c.devices, p);
    const where = c.loose ? '這裡' : '這台車';
    const acNote = r.ac2 ? `<p class="w-note warn">${where}有 ${r.ac2} 台要返廠重置 AC2（格子寫「AC2」），電量資料進不來，重置好前先不算${
      r.n ? `，上面的 % 只算其他 ${r.n} 台` : ''}；重置好、開始回報後就會自動算進去。</p>` : '';
    const note = acNote + (r.dark && r.dark * 2 > r.n - r.off
      ? `<p class="w-note warn">${where}有連線的平板一半以上只在晚上回報（格子寫「?」），白天用過、晚上充飽就看不出來，實際使用率會偏低。</p>`
      : r.conn ? `<p class="w-note warn">格子寫「連」的 ${r.conn} 台${p.span}有連線、KPI 有算到，但沒看到比放著更快的掉電，看起來沒拿出去用。</p>`
        : r.yes ? `<p class="w-note">有連線的平板，${p.word}都看得到真的有用 👍</p>` : '');
    return `${realPeriodsHtml(c.devices)}${realWidget(r, p, `實際使用率（估計，${periodName(p)}）`, note)}
      <section class="grp"><h2 class="sec-h">${rows ? '充電車格子（照實體排）' : '每一台'}</h2><div class="card grid-card">${grid}</div>
        <p class="sec-foot">點格子可以看那一台${p.word}真的用了哪幾天，和電量紀錄圖。</p>${realLegend(p)}</section>
      ${realHow(p)}
      <p class="foot"><a class="glass" href="${home()}">${ICON.back}看其他充電車</a></p>`;
  }
  function cartUsageHtml(c, u, p, grid, rows, extra = '') {
    const target = useTh();
    const need = short(u);
    const where = c.loose ? '這裡' : '這台車';
    const left = u.unused.length - u.ac2;
    const box = !u.unused.length
      ? `<p class="w-note">🎉 ${where}的 ${u.n} 台${p.word}都有連上過，教育部都會算有用</p>`
      : `<p class="w-note warn">${where}有 ${u.unused.length} 台${p.span}還沒連上過管理系統，教育部還不會算${u.unused.length > 1 ? '它們' : '它'}有用。${
        left ? `請把格子寫「未」的${u.ac2 ? ` ${left} 台` : ''}平板開機、連上學校 Wi-Fi，連上一次就會算進去。` : ''}${
        u.ac2 ? `寫「AC2」的 ${u.ac2} 台管理描述檔已過期，要返廠重置 AC2 才算得到。` : ''}${
        need ? `要到 ${target}%，還差 ${need} 台。` : `不過已經達到 ${target}%。`}</p>`;
    return `${periodsHtml(c.devices)}${useWidget(u, p, `KPI 使用率（教育部，${periodName(p)}）`, box)}
      <section class="grp"><h2 class="sec-h">${rows ? '充電車格子（照實體排）' : '每一台'}</h2><div class="card grid-card">${grid}</div>
        <p class="sec-foot">點格子可以看那一台${p.word}有沒有算到使用。</p>${useLegend(p)}</section>
      ${extra}${howHtml()}
      <p class="foot"><a class="glass" href="${home()}">${ICON.back}看其他充電車</a></p>`;
  }

  function renderCart() {
    const c = data.carts.find((x) => x.key === CART);
    if (!c) {
      document.title = '找不到這台車';
      $('#app').innerHTML = `${navHtml({ title: '找不到這台車', back: true })}<header class="hero"><h1>找不到「${esc(CART)}」車</h1>${stamp()}</header>
        <p class="foot"><a class="glass" href="${home()}">${ICON.back}看全部充電車</a></p>`;
      return;
    }
    list = c.devices;
    let unnamed = 0;
    for (const d of list) d.lbl = d.slot != null ? pad(d.slot) : d.code || `?${++unnamed}`;
    // 打勾「已檢查」的排到最後
    const todo = list.filter(isProblem).sort((a, b) => isDone(c, a) - isDone(c, b) || rank(a) - rank(b) || (a.battery ?? 0) - (b.battery ?? 0));
    const stale = list.filter(isStale);
    const s = cartStat(c);
    const p = curPeriod();
    const u = usage(list, p.start);
    const rows = shelfRows(list);
    // 同一套格子：電量分頁用 cell、使用率分頁用 useCell
    const gridOf = (fn) => (rows
      ? shelf(`上層 1–${SHELF} 號`, rows.top.map((x) => fn(x)).join('')) + shelf(`下層 ${SHELF + 1}–${SHELF * 2} 號`, rows.bottom.map((x) => fn(x)).join(''))
        + (rows.extra.length ? shelf('其他', rows.extra.map((d) => fn({ d })).join(''), ' extra') : '')
      : looseShelves(c, list, fn));
    const sub = (d) => [d.slot != null ? '號' : '', d.teacher ? '老師機' : ''].filter(Boolean).join('・');
    // 沒回報的平板該怎麼處理：要 AC2／有連線／很久沒連上，只有一種時用完整說法，混在一起時逐項列出
    const ac = s.ac2;
    const lk = s.linked;
    const off = stale.length - lk - ac;
    const fixText = (offlineFix) => (!ac && !lk ? offlineFix
      : !ac && !off ? `它們最近都有連上網路（有開機），只是電量資料沒更新。${LINKED_FIX}`
        : !lk && !off ? `這些平板的${AC2_FIX}`
          : `其中 ${[ac && `${ac} 台管理描述檔已過期、遠端救不回來（格子寫「AC2」），請返廠重置 AC2`,
            lk && `${lk} 台最近有連上網路，只是電量沒更新（格子寫「連線」），請資訊組在 Jamf 處理`,
            off && `${off} 台很久沒連上，請把它們開機、連上學校 Wi-Fi`].filter(Boolean).join('；')}。`);
    // 要處理的平板：一列一台（像「提醒事項」），右邊的圓圈打勾＝已檢查
    const todoHtml = todo.length
      ? todo.map((d) => `<li class="todo lv-${level(d)}${d.flags.includes('night') || d.flags.includes('persist') ? ' nt' : ''}${isDone(c, d) ? ' done' : ''}">
          <button type="button" class="row todo-b" data-i="${list.indexOf(d)}"><span class="slot"><b>${esc(no(d))}</b><small>${sub(d)}</small></span>
          <span class="row-main"><span class="todo-top">${batt(d)}<b class="pct">${d.battery ?? '?'}%</b>${tags(d)}</span>
          <span class="adv">${esc(advice(d))}</span><span class="meta">${ago(d.reportedAt)}回報${isDone(c, d) ? '・已檢查' : ''}</span></span></button>
          <label class="check"><input type="checkbox" data-done="${esc(doneKey(c, d))}" aria-label="${esc(name(d))}已檢查"${isDone(c, d) ? ' checked' : ''}><span aria-hidden="true">已檢查</span></label></li>`).join('')
      // 沒有要處理的：要看有回報的有幾台，整車都沒回報時不能說「沒問題」
      : s.mode === 'dead' && list.length
        ? `<li class="empty warn">${c.loose ? '這' : '整車'} ${list.length} 台都超過 ${staleDays()} 天${lk || ac ? '沒有電量資料' : '沒回報'}，最後一次是 ${when(s.last)}（${ago(s.last)}），所以看不到現在的電量。${
          fixText(OFFLINE_FIX)}</li>`
        : s.mode === 'mostly'
          ? `<li class="empty warn">有回報的 ${s.ok} 台都正常，但另外 ${stale.length} 台超過 ${staleDays()} 天沒有電量資料。${
            fixText('請把它們開機、連上學校 Wi-Fi。')}清單在下方。</li>`
          : stale.length || s.wait
            ? `<li class="empty">有回報的 ${s.ok} 台都正常 👍<small>另有 ${[s.wait && `${s.wait} 台沒連線`, stale.length && `${stale.length} 台很久沒回報`].filter(Boolean).join('、')}，見下方。</small></li>`
            : `<li class="empty">🎉 ${c.loose ? '這裡' : '這台車'}目前沒有要處理的平板</li>`;
    // 沒連線（上次回報時在充電）：列在「要處理」下面，請老師檢查 Wi-Fi，不用換充電線
    const waits = list.filter(isOffline);
    const waitHtml = waits.length
      ? `<section class="grp"><h2 class="sec-h">沒連線，請檢查 Wi-Fi（${waits.length} 台）</h2>
        <div class="card pad"><ul class="stale">${waits.map((d) => `<li><button type="button" data-i="${
          list.indexOf(d)}"><b>${esc(no(d))}</b><small>${ago(d.reportedAt)}</small></button></li>`).join('')}</ul></div>
        <p class="sec-foot">這些平板上次回報時正在充電，之後就沒連線，看不到現在的電量。請確認 Wi-Fi 有開、有連上學校網路，連上後這裡就會更新。</p></section>`
      : '';
    // 整車都沒回報時，上面已經說明，格子也寫了幾天沒回報，不再重複列一次
    const staleHtml = stale.length && s.fresh
      ? `<section class="grp"><h2 class="sec-h">${staleDays()} 天以上沒回報（${stale.length} 台）</h2>
        <div class="card pad"><ul class="stale">${stale.map((d) => `<li><button type="button"${needAc2(d) ? ' class="ac2"' : linked(d) ? ' class="linked"' : ''} data-i="${
          list.indexOf(d)}"><b>${esc(no(d))}</b><small>${needAc2(d) ? 'AC2' : linked(d) ? '有連線' : ago(d.reportedAt)}</small></button></li>`).join('')}</ul></div>
        <p class="sec-foot">${!ac && !lk ? '這些平板很久沒連上 Wi-Fi，看不到現在的電量。可能沒開機、沒電關機或不在車上，有空請開機連網。'
          : !ac && !off ? `這些平板最近有連上網路（有開機），只是電量資料沒更新，看不到現在的電量。${LINKED_FIX}`
            : !lk && !off ? `這些平板的${AC2_FIX}`
              : `${[ac && `標「AC2」的 ${ac} 台管理描述檔已過期、遠端救不回來，請返廠重置 AC2`,
                lk && `標「有連線」的 ${lk} 台最近有連上網路，只是電量資料沒更新，請資訊組在 Jamf 處理`,
                off && `其他 ${off} 台很久沒連上 Wi-Fi，可能沒開機、沒電關機或不在車上，有空請開機連網`].filter(Boolean).join('；')}。`}</p></section>`
      : '';
    document.title = viewTitle(c);
    const i = info(c);
    const owner = i && (i.keeper || i.place) ? `<p class="owner">${i.keeper ? `保管老師 <b>${esc(i.keeper)}</b>` : ''}${
      i.keeper && i.place ? '・' : ''}${i.place ? `地點 <b>${esc(i.place)}</b>` : ''}</p>` : '';
    const tone = view === 'usage' ? useTone(u) : view === 'real' ? 'tint' : cartLook(c, s).tone;
    const head = `${navHtml({ title: cartName(c), back: true, qr: true })}
      <header class="hero hero-cart">${ico(c, tone, ' xl')}<div class="hero-main"><h1>${esc(viewTitle(c))}</h1>${owner}${stamp()}</div></header>
      <div>${authHtml()}</div>${tabsHtml(u, list)}`;
    if (view === 'usage') {
      // 上課使用試辦（12/3–12/9）的「🧪 今天有沒有拿來上課」12/11 起由「實際使用」分頁取代，不再顯示
      $('#app').innerHTML = head + cartUsageHtml(c, u, p, gridOf((x) => useCell(x, p)), rows);
      return;
    }
    if (view === 'real') {
      $('#app').innerHTML = head + cartRealHtml(c, p, real ? gridOf((x) => realCell(x, p)) : '', rows);
      return;
    }
    $('#app').innerHTML = `${head}${battWidget(s, `${cartName(c)}電量`)}
      <section class="grp"><h2 class="sec-h">要處理的平板</h2><ul class="list todos">${todoHtml}</ul>${
        todo.length ? '<p class="sec-foot">檢查完可以按右邊的圓圈打勾（只存在這支手機），平板回報新電量時會自動取消。</p>' : ''}</section>
      ${toolsHtml()}
      <section class="grp"><h2 class="sec-h">${rows ? '充電車格子（照實體排）' : '每一台的電量'}</h2><div class="card grid-card">${gridOf(cell)}</div>
        <p class="sec-foot">點格子可以看那一台的詳細狀況。</p>${legend()}</section>
      ${waitHtml}${staleHtml}
      <p class="foot"><a class="glass" href="${home()}">${ICON.back}看其他充電車</a></p>`;
  }

  function render() {
    guardReal();
    if (CART) {
      renderCart();
      drawQr();
    } else renderIndex();
    syncPick();
    prepLogin();
    fbSync();
  }

  // ── 點格子：寬螢幕跳出指著那一格的小視窗（popover），手機從下面滑出（sheet）──────
  // 點清單裡的平板（要處理、沒回報）也一樣：先捲到格子那裡，再指著那一格
  function popEl() {
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'pop';
      pop.className = 'pop';
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-modal', 'false');
      pop.hidden = true;
      pop.innerHTML = `<span class="pop-arrow" aria-hidden="true"></span><span class="pop-grab" aria-hidden="true"></span>
        <div class="pop-body" aria-live="polite"></div><button type="button" class="pop-x" data-act="pop-close" aria-label="關閉">${ICON.close}</button>`;
      document.body.appendChild(pop);
    }
    return pop;
  }
  const sheetMode = () => !WIDE.matches;
  const anchorOf = (i) => document.querySelector(`.cell[data-i="${i}"]`);
  function markPicked() {
    document.querySelectorAll('.cell.on').forEach((x) => x.classList.remove('on'));
    if (picked != null) anchorOf(picked)?.classList.add('on');
  }
  function fillPick(p) {
    const d = list[picked];
    p.querySelector('.pop-body').innerHTML = pickedHtml();
    p.setAttribute('aria-label', d ? name(d) : '平板詳細');
    p.classList.toggle('sheet', sheetMode());
    // 手機的滑出視窗會蓋住頁面最下面，頁面底下多留一樣高的空白，最後幾格才捲得上來
    document.body.style.paddingBottom = sheetMode() ? `${p.offsetHeight + 16}px` : '';
  }
  // from：按下的按鈕（格子不在畫面上時就指著它）
  function openPick(i, viaKeys, from) {
    const p = popEl();
    clearTimeout(popTimer);
    picked = i;
    markPicked();
    const wasOpen = !p.hidden && !p.classList.contains('closing');
    p.classList.remove('closing', 'enter', 'swap');
    p.hidden = false;
    fillPick(p);
    const a = anchorOf(i) || from;
    if (a) reveal(a);
    if (!calm()) { void p.offsetWidth; p.classList.add(wasOpen ? 'swap' : 'enter'); }
    if (viaKeys) p.querySelector('.pop-x').focus(); // 用鍵盤打開：焦點移到「關閉」，按 Esc 會回到格子
  }
  function closePick(backToCell) {
    if (!pop || pop.hidden) return;
    const i = picked;
    picked = null;
    markPicked();
    document.body.style.paddingBottom = '';
    const hide = () => { pop.hidden = true; pop.classList.remove('closing', 'enter', 'swap'); };
    if (calm()) hide();
    else {
      pop.classList.add('closing');
      popTimer = setTimeout(hide, 160);
    }
    if (backToCell && i != null) anchorOf(i)?.focus();
  }
  // 重畫（每 5 分鐘、切換分頁、登入）後：小視窗換成新內容、重新對準；那一格不見了就收起來
  function syncPick() {
    if (!pop || pop.hidden || pop.classList.contains('closing')) return;
    const a = picked != null && anchorOf(picked);
    if (!a) { closePick(false); return; }
    fillPick(pop);
    place(a);
  }
  // 讓那一格看得到（手機上要在滑出視窗的上面），再把小視窗對準它
  function reveal(a) {
    const p = popEl();
    const r = a.getBoundingClientRect();
    const vh = window.innerHeight;
    const sheet = p.classList.contains('sheet');
    const bottom = vh - (sheet ? p.offsetHeight + 16 : 0);
    const docTop = r.top + window.scrollY;
    let y = window.scrollY; // 要捲到哪裡
    if (r.top < NAV_H || r.bottom > bottom - 8) {
      const max = document.documentElement.scrollHeight - vh;
      const want = docTop - (NAV_H + Math.max(0, (bottom - NAV_H - r.height) / 2));
      y = Math.max(0, Math.min(max, want));
    }
    place(a, docTop - y); // docTop - y＝捲完以後這一格在畫面上的位置
    // 12/14：寬螢幕的小視窗放在格子下面、但比畫面剩下的高度還高（有電量紀錄的圖時）→ 再往下捲一點讓整個小視窗看得到；
    // 那一格最多捲到最上面一排按鈕的下面，不會被蓋住
    if (!sheet && p.dataset.side === 'below') {
      const over = parseFloat(p.style.top) + p.offsetHeight - y - (vh - 12);
      if (over > 0) y += Math.min(over, Math.max(0, docTop - y - NAV_H - 8));
    }
    if (Math.abs(y - window.scrollY) > 1) window.scrollTo({ top: y, behavior: calm() ? 'auto' : 'smooth' });
  }
  // 小視窗的內容變了（電量紀錄讀到了、換成今天／3 天／14 天）：高度會變，重新對準
  function refit() {
    const a = pop && !pop.hidden && picked != null && anchorOf(picked);
    if (a) reveal(a);
  }
  // 寬螢幕：放在那一格下面（下面放不下就放上面），箭頭指著那一格；位置用整頁座標，捲動時跟著頁面走
  function place(a, vTop) {
    const p = popEl();
    if (p.classList.contains('sheet')) {
      p.style.left = '';
      p.style.top = '';
      return;
    }
    const r = a.getBoundingClientRect();
    const top = vTop ?? r.top;
    const w = p.offsetWidth;
    const h = p.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const minX = 12;
    const cx = r.left + r.width / 2;
    const left = Math.max(minX, Math.min(cx - w / 2, vw - w - 12));
    const below = top + r.height + 14 + h <= window.innerHeight - 8 || top - 14 - h < NAV_H;
    const docTop = r.top + window.scrollY;
    p.dataset.side = below ? 'below' : 'above';
    p.style.left = `${left + window.scrollX}px`;
    p.style.top = `${below ? docTop + r.height + 12 : docTop - 12 - h}px`;
    p.style.setProperty('--ax', `${Math.max(22, Math.min(w - 22, cx - left))}px`);
  }
  let resizeFrame = 0;
  window.addEventListener('resize', () => { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(syncPick); });

  // ── 已檢查打勾（只存在這個瀏覽器；平板回報新電量時鍵就變了，打勾自動消失） ──
  const doneKey = (c, d) => `${c.key}:${d.slot != null ? pad(d.slot) : d.code || ''}@${d.reportedAt || ''}`;
  const isDone = (c, d) => Boolean(done[doneKey(c, d)]);
  function loadDone() {
    try {
      const o = JSON.parse(localStorage.getItem(DONE_KEY) || '{}') || {};
      const cut = Date.now() - 14 * 86400000; // 兩週前的打勾就清掉（這裡在頁面一開始就跑，不能用後面才定義的 DAY_MS）
      return Object.fromEntries(Object.entries(o).filter(([, t]) => t > cut));
    } catch { return {}; }
  }
  function saveDone() { try { localStorage.setItem(DONE_KEY, JSON.stringify(done)); } catch { /* 無痕模式等 */ } }

  // 畫面下方的小提示（複製好了…），3.2 秒後自己消失
  function toast(msg) {
    let el = $('#toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  const scope = () => (CART ? data.carts.filter((c) => c.key === CART) : data.carts); // 首頁＝全部，車子頁面＝這台車
  const problemText = (d) => d.flags.filter((f) => FLAG[f] && f !== 'stale').map((f) => FLAG[f].t).join('、');

  // ── 複製要處理清單（可以貼到 LINE；打勾已檢查的不列） ──
  async function copyList() {
    const items = scope().flatMap((c) => c.devices.filter((d) => isProblem(d) && !isDone(c, d)).map((d) => ({ c, d })));
    const text = items.length
      ? [`iPad 電量要處理（資料時間 ${when(data.generatedAt)}）`,
        ...items.map(({ c, d }) => `・${cartName(c)} ${name(d)}${who(c) ? `（${who(c)}）` : ''}：${d.battery ?? '?'}%（${problemText(d)}）`)].join('\n')
      : '目前沒有要處理的平板 🎉';
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // 舊瀏覽器或不允許時：用看不見的文字框複製
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    toast(!ok ? '複製失敗，請改用截圖' : items.length ? `已複製 ${items.length} 台的清單，可以貼到 LINE` : '目前沒有要處理的平板 🎉');
  }

  // ── 列印巡車單：每車一張，給資訊小志工帶去教室 ─────────────────
  // 上面是給老師看的說明，單子留給老師；要處理的 iPad 由小志工帶回資訊組，送回時在單子上打勾。
  // 車子頁面印這台車；首頁印每一台有 iPad 要帶回的車，一車一頁。直接按 Ctrl+P 也是印巡車單。
  // 黑白印表機也看得懂：除了顏色，每格再用一個字標問題。登入後才印保管老師與地點。
  const MARK = { critical: '危', low: '低', night: '夜', persist: '續', stale: '久' };
  const marks = (d) => (isStale(d) ? ['stale'] : d.flags.filter((f) => MARK[f] && f !== 'stale')).map((f) => MARK[f]).join('');
  // 要帶回資訊組的：電量有問題的，加上管理描述檔過期、要返廠用 AC2 重置的
  const takeBack = (d) => isProblem(d) || needAc2(d);
  const takeWhy = (d) => (needAc2(d) ? '要回資訊組重新設定（AC2）' : problemText(d));
  // 首頁不印資訊小志工自己那組（R）和不在車上的平板（其他）：沒有保管老師可以給
  const sheetCarts = () => (CART ? scope() : data.carts.filter((c) => !c.loose && c.devices.some(takeBack)));
  function sheetHtml(c, t, legend, printedAt) {
    const take = c.devices.filter(takeBack);
    // 很久沒回報、但不是 AC2 也不是「有連線」的：多半沒開機或不在車上，請小志工順便看
    const off = c.devices.filter((d) => isStale(d) && !needAc2(d) && !linked(d));
    const wait = c.devices.filter(isOffline);
    const slot = (d) => {
      const cls = isOffline(d) ? 'stale' : isStale(d) ? `stale${needAc2(d) ? ' ac2' : ''}` : d.flags.includes('critical') ? 'crit' : (d.battery ?? 0) < t.low ? 'low' : 'ok';
      const flag = takeBack(d);
      return `<div class="ps-slot ${cls}${flag ? ' flag' : ''}"><span class="n">${esc(d.slot != null ? pad(d.slot) : d.code || '?')}</span><span class="v">${
        isStale(d) ? (needAc2(d) ? 'AC2' : staleAge(d)) : isOffline(d) ? '離線' : `${d.battery ?? '?'}%`}</span><span class="m">${marks(d) || '&nbsp;'}</span>${flag ? '<span class="box">□</span>' : ''}</div>`;
    };
    const vacant = (n) => `<div class="ps-slot vacant"><span class="n">${pad(n)}</span><span class="v">空</span><span class="m">&nbsp;</span></div>`;
    const psShelf = (lbl, cells) => `<div class="ps-shelf"><span class="ps-lbl">${lbl}</span>${cells}</div>`;
    const r = shelfRows(c.devices);
    const grid = r
      ? `<div class="ps-shelves">${psShelf('上層', r.top.map((x) => (x.d ? slot(x.d) : vacant(x.no))).join(''))}${
        psShelf('下層', r.bottom.map((x) => (x.d ? slot(x.d) : vacant(x.no))).join(''))}${r.extra.length ? psShelf('其他', r.extra.map(slot).join('')) : ''}</div>`
      : `<div class="ps-grid">${c.devices.map(slot).join('')}</div>`;
    const letter = take.length
      ? `老師您好：我們是資訊組的<b>資訊小志工</b>。學校的 iPad 電量監控發現${c.loose ? '這一組' : '這台充電車'}有 <b>${take.length} 台 iPad</b> 需要處理（電量太低、充不進電，或要回資訊組重新設定）。我們先把下面這幾台<b>帶回資訊組</b>檢查、充電，處理好會送回原來的格子。<b>這張單子請老師留著</b>，可以對照哪幾台被帶走；有問題請找資訊組。謝謝老師！`
      : `老師您好：我們是資訊組的<b>資訊小志工</b>。${c.loose ? '這一組' : '這台充電車'}目前<b>沒有要帶回資訊組的 iPad</b>，謝謝老師平常幫忙充電！${
        off.length ? `下面有 ${off.length} 台很久沒有回報電量，我們會順便看看有沒有在車上、有沒有開機。` : ''}`;
    const rows = take.map((d) => `<tr><td class="ps-where"><b>${esc(name(d))}</b></td>
      <td class="ps-num">${isStale(d) ? '—' : `${d.battery ?? '?'}%`}</td>
      <td class="ps-why">${esc(takeWhy(d))}<small>${when(d.reportedAt)} 回報</small></td>
      <td class="ps-tick">□</td><td class="ps-tick">□<small>＿月＿日</small></td></tr>`).join('');
    // 超過 8 台（例如整車要回去重設 AC2）改成精簡的勾選格，一車還是印在一張
    const why = Object.entries(take.reduce((m, d) => ({ ...m, [takeWhy(d)]: (m[takeWhy(d)] || 0) + 1 }), {}))
      .map(([k, n]) => `${esc(k)} ${n} 台`).join('；');
    const list = take.length > 8
      ? `<p class="ps-why-sum">${why}</p><div class="ps-ticks">${take.map((d) => `<span class="ps-tk"><b>${esc(no(d))}</b><i>收□</i><i>回□</i></span>`).join('')}</div>`
      : `<table class="ps-table"><thead><tr><th>號碼</th><th>電量</th><th>為什麼要帶回</th><th>已收走</th><th>已送回</th></tr></thead><tbody>${rows}</tbody></table>`;
    return `<section class="ps-page">
      <header class="ps-head"><h1>🔌 ${esc(cartName(c))}${c.tile ? '' : ' iPad '}巡車單</h1>
        <p>${who(c) ? `保管：${esc(who(c))}・` : ''}資料時間 ${when(data.generatedAt)}・列印時間 ${printedAt}</p></header>
      <div class="ps-letter"><h2>給老師的說明</h2><p>${letter}</p></div>
      ${take.length ? `<h2>要帶回資訊組的 iPad（${take.length} 台）</h2>
      ${list}
      <p class="ps-sign">收走日期：＿＿月＿＿日　　小志工：＿＿＿＿＿＿＿＿　　共收走 ＿＿ 台</p>` : ''}
      ${off.length ? `<p class="ps-note">另有 ${off.length} 台 ${staleDays()} 天以上沒回報（號碼 ${off.map((d) => esc(no(d))).join('、')}）：可能沒開機、沒連上 Wi-Fi 或不在車上。在車上的請開機，連上學校 Wi-Fi 就會回報，不用帶走。</p>` : ''}
      ${wait.length ? `<p class="ps-note">另有 ${wait.length} 台沒連線（號碼 ${wait.map((d) => esc(no(d))).join('、')}，格子寫「離線」）：上次回報時正在充電，之後沒連上 Wi-Fi。請看 Wi-Fi 有沒有開、有沒有連上學校網路，不用帶走。</p>` : ''}
      <h2>資訊小志工怎麼做</h2>
      <ol class="ps-steps">
        <li>先把上面的「給老師的說明」拿給老師看。</li>
        ${take.length ? `<li>照下面的格子圖找到<b>粗框、右上角有 □</b> 的 iPad，核對號碼後收走，在上面的「已收走」（收□）打勾。</li>
        <li>這張單子交給老師留著，iPad 帶回資訊組。</li>
        <li>修好送回原來的格子時，在「已送回」（回□）打勾。</li>` : '<li>這台車沒有要帶走的 iPad，這張單子交給老師就好。</li>'}
      </ol>
      <div class="ps-cart"><h3>格子圖${r ? '（上層 1–16 號、下層 17–32 號）' : ''}<small>${c.devices.length} 台${take.length ? `・要帶回 ${take.length} 台` : ''}</small></h3>${grid}</div>
      ${legend}
      <p class="ps-foot">印出後電量仍會變動，以現場平板右上角的電量為準；送回的 iPad 當晚充飽後，網頁上的標記會自動消失。</p>
      <p class="ps-credit"><span class="ps-cw"><img src="${ROOT}akai-logo.png" alt="">原作：桃園石門國小 阿凱老師</span><span class="ps-cw"><img src="${
        ROOT}watt-logo.svg" alt="">修改：瓦特老師</span><span>開源專案 ipad-battery-monitor・MIT 授權</span></p>
    </section>`;
  }
  function buildPrintSheet() {
    if (!data) return;
    const t = th();
    let box = $('#print-sheet');
    if (!box) {
      box = document.createElement('div');
      box.id = 'print-sheet';
      box.className = 'print-sheet';
      box.setAttribute('aria-hidden', 'true');
      document.body.appendChild(box);
    }
    const legend = `<div class="ps-legend">
      <span><i class="ps-ok"></i>${t.low}% 以上</span><span><i class="ps-low"></i>${t.critical}–${t.low - 1}%</span>
      <span><i class="ps-crit"></i>低於 ${t.critical}%</span><span><i class="ps-stale"></i>${staleDays()} 天以上沒回報</span><span><i class="ps-ac2"></i>AC2：要回資訊組重新設定</span>
      <span class="ps-key">粗框＋□＝要帶回資訊組　危＝低於 ${t.critical}%　低＝低於 ${t.low}%　夜＝半夜沒充飽　續＝連續低電量　久＝很久沒回報</span></div>`;
    const printedAt = when(new Date().toISOString());
    const carts = sheetCarts();
    box.innerHTML = carts.length ? carts.map((c) => sheetHtml(c, t, legend, printedAt)).join('')
      : `<section class="ps-page"><header class="ps-head"><h1>🔌 iPad 巡車單</h1><p>資料時間 ${when(data.generatedAt)}・列印時間 ${printedAt}</p></header>
        <p class="ps-empty">目前沒有要帶回資訊組的 iPad 🎉</p></section>`;
  }
  function printSheet() {
    buildPrintSheet();
    if (!CART) {
      const n = sheetCarts().length;
      toast(n ? `會印 ${n} 張巡車單（每車一張）` : '目前沒有要帶回資訊組的 iPad 🎉');
      if (!n) return;
    }
    window.print();
  }
  window.addEventListener('beforeprint', buildPrintSheet);

  // ── QR 碼：第一次用到才載入產生器，畫好的 SVG 留著重複用 ──────────
  function loadQrLib() {
    if (window.qrcode) return Promise.resolve();
    if (!qrLoading) {
      qrLoading = new Promise((ok, bad) => {
        const s = document.createElement('script');
        s.src = QR_LIB;
        s.integrity = QR_SRI;
        s.crossOrigin = 'anonymous';
        s.referrerPolicy = 'no-referrer';
        s.onload = ok;
        s.onerror = () => { qrLoading = null; bad(new Error('QR 碼產生器載入失敗')); };
        document.head.appendChild(s);
      });
    }
    return qrLoading;
  }
  async function makeQr() {
    if (!qrSvg) {
      await loadQrLib();
      const q = window.qrcode(0, 'M');
      q.addData(PAGE_URL);
      q.make();
      qrSvg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true, alt: '這一頁的 QR 碼' });
    }
    return qrSvg;
  }
  // 先在背景把 QR 碼做好，按下按鈕就能馬上放大；沒網路或被擋時就不顯示按鈕，不影響電量資料
  function drawQr() {
    makeQr().catch(() => { const b = $('#qr'); if (b) b.hidden = true; });
  }
  function openQr() {
    if (!qrSvg) { makeQr().then(openQr, () => {}); return; }
    let box = $('#qr-big');
    if (!box) {
      box = document.createElement('div');
      box.id = 'qr-big';
      box.className = 'qr-big';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', '這台車的 QR 碼');
      document.body.appendChild(box);
    }
    box.classList.remove('closing');
    const c = data?.carts.find((x) => x.key === CART);
    box.innerHTML = `<div class="qr-sheet"><p class="qr-title">${esc(c ? pageTitle(c) : CART)}</p>${c && who(c) ? `<p>${esc(who(c))}</p>` : ''}<div class="qr-img">${qrSvg}</div>
      <p>用手機相機掃描，打開後加到書籤或主畫面，下次就能直接看。</p><p class="qr-url">${esc(PAGE_URL)}</p>
      <button type="button" class="glass qr-close">關閉</button></div>`;
    box.hidden = false;
    box.querySelector('.qr-close').focus();
  }
  const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; // 手機設定「減少動態效果」
  // 關閉時先縮小淡出（style.css 的 .closing，150 ms）再藏起來
  function closeQr() {
    const box = $('#qr-big');
    if (!box || box.hidden || box.classList.contains('closing')) return;
    let timer = 0;
    const done = () => {
      clearTimeout(timer);
      if (!box.classList.contains('closing')) return;
      box.classList.remove('closing');
      box.hidden = true;
      $('#qr')?.focus();
    };
    box.classList.add('closing');
    if (calm()) { done(); return; }
    box.addEventListener('animationend', done, { once: true });
    timer = setTimeout(done, 300); // 萬一動畫沒跑完（例如分頁在背景）也要關得掉
  }
  // 第一次打開頁面：內容依序浮現（每個間隔 35 ms，最多排 12 個），圓環從 0 畫到現在的數字。最上面一排按鈕不動，位置要固定
  function intro() {
    if (calm()) return;
    const items = [...$('#app').children].filter((el) => !el.matches('.navbar') && el.getClientRects().length)
      .flatMap((el) => {
        const inner = el.querySelector(':scope > .rings, :scope > .list');
        return inner ? [el.firstElementChild, ...inner.children] : [el];
      });
    items.forEach((el, i) => {
      el.style.setProperty('--i', Math.min(i, 12));
      el.classList.add('rise');
    });
    document.body.classList.add('draw');
    setTimeout(() => document.body.classList.remove('draw'), 1200); // 之後自動更新重畫時不再畫一次
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (pop && !pop.hidden) closePick(true);
      else closeQr();
    }
    // 分頁按鈕上按左右鍵切換
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target.closest?.('.view-tab')) {
      e.preventDefault();
      const tabs = tabList();
      const i = tabs.indexOf(view);
      setView(tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length], true);
    }
  });
  // 切換分頁或期間：網址跟著改（#usage、#usage-month…），重新整理或分享連結都會停在同一個地方
  function setView(v, focus, p = uPeriod) {
    let next = v === 'usage' || v === 'real' ? v : 'batt';
    if (next === 'real' && !real) next = 'usage'; // 實際使用只有管理員
    wantReal = false;
    const per = ['today', 'week', 'month'].includes(p) ? p : 'term';
    if (next !== view || per !== uPeriod) {
      view = next;
      uPeriod = per;
      try { history.replaceState(null, '', hashOf() || location.pathname + location.search); } catch { /* 舊瀏覽器 */ }
      render();
    }
    if (focus) $(`#tab-${next}`)?.focus();
  }
  window.addEventListener('hashchange', () => {
    if (!data) return;
    const h = fromHash();
    setView(h.v, false, h.p);
  });
  // 打勾「已檢查」：存起來、重畫，焦點留在同一個勾選框
  document.addEventListener('change', (e) => {
    const k = e.target.dataset?.done;
    if (!k) return;
    if (e.target.checked) done[k] = Date.now();
    else delete done[k];
    saveDone();
    render();
    document.querySelector(`[data-done="${CSS.escape(k)}"]`)?.focus();
  });

  // ── 玻璃按鈕的按下效果、往下捲時的頁首霧面與小標題 ─────────────────
  // 從手指按下的位置發亮（style.css 的 --px／--py）
  document.addEventListener('pointerdown', (e) => {
    const g = e.target.closest?.('.glass');
    if (!g) return;
    const r = g.getBoundingClientRect();
    g.style.setProperty('--px', `${Math.round(((e.clientX - r.left) / r.width) * 100)}%`);
    g.style.setProperty('--py', `${Math.round(((e.clientY - r.top) / r.height) * 100)}%`);
  }, { passive: true });
  document.addEventListener('touchstart', () => {}, { passive: true }); // iPhone 的 Safari 要有這行，按下去的效果（:active）才會出現
  // 往下捲：頁首按鈕後面加霧面；大標題捲上去以後，最上面一排中間出現小標題（跟 iPad 的 App 一樣）
  const onScroll = () => {
    document.body.classList.toggle('scrolled', window.scrollY > 4);
    document.body.classList.toggle('titled', window.scrollY > 56);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // ── 請這車回報電量（登入的老師）──────────────────────────
  // 按下去只在 Firebase 的 refresh/{車號} 寫一筆伺服器時間；監控電腦每 2 分鐘來看一次，
  // 對這一車送 Jamf「更新清查」，等 3 分鐘讓 iPad 回報，再抓資料上傳，最後寫回結果（ackAt＝已送出、doneAt＝做完）。
  // 同一車 10 分鐘內只能按一次（規則擋）。每按一次，這車今天在使用率裡會算「有連線」，不要天天按。
  const REFR_GAP_MIN = 10;
  const fsUrl = (path) => `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(data.login.projectId)}/databases/(default)/documents${path}`;
  const tsOf = (f) => (f?.timestampValue ? Date.parse(f.timestampValue) : 0);
  const hm = (ms) => new Date(ms).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
  async function loadRefresh(token) {
    if (!/^[A-Z]$/.test(CART || '')) return null;
    try {
      const r = await fetch(fsUrl(`/refresh/${CART}`), { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (r.status === 404) return {}; // 登入的老師、這車還沒按過
      if (!r.ok) return null; // 沒有權限（403）就不顯示
      const f = (await r.json())?.fields || {};
      return { requestedAt: tsOf(f.requestedAt), ackAt: tsOf(f.ackAt), doneAt: tsOf(f.doneAt),
        sent: Number(f.sent?.integerValue) || 0, result: String(f.result?.stringValue || '') };
    } catch {
      return null;
    }
  }
  function refrState() {
    if (!refr) return null;
    const { requestedAt: q = 0, ackAt: a = 0, doneAt: d = 0 } = refr;
    if (!q) return 'idle';
    if (d >= q) return 'done';
    if (a >= q) return 'sent';
    return Date.now() - q > 15 * 60e3 ? 'stuck' : 'wait';
  }
  function refrRow() {
    const st = refrState();
    if (!st) return '';
    const busy = st === 'wait' || st === 'sent';
    const left = refr.requestedAt ? Math.ceil((refr.requestedAt + REFR_GAP_MIN * 60e3 - Date.now()) / 60e3) : 0;
    const sub = st === 'wait' ? `${hm(refr.requestedAt)} 已送出要求，監控電腦約 2 分鐘內收到`
      : st === 'sent' ? (refr.result || '已請 iPad 回報，約 3 分鐘後更新網頁')
        : st === 'stuck' ? `${hm(refr.requestedAt)} 的要求監控電腦還沒處理，可能沒開機；可以再按一次`
          : st === 'done' ? `${refr.result}${left > 0 ? `・${left} 分鐘後可以再按` : ''}`
            : '叫這車的 iPad 馬上回報，約 5～7 分鐘網頁更新（只有登入的老師看得到）';
    const off = busy || (st === 'done' && left > 0);
    return `<li><button type="button" class="row act" data-act="refresh"${off ? ' disabled' : ''}><span class="ico t-tint" aria-hidden="true">${ICON.sync}</span><span class="row-main"><span class="row-title">${busy ? `${esc(CART)} 車更新中…` : '請這車回報電量'}</span><span class="row-sub">${esc(sub)}</span></span></button></li>`;
  }
  // 等待中每 20 秒看一次進度；做完就重讀電量資料
  function watchRefresh() {
    clearTimeout(refrTimer);
    const st = refrState();
    if (st !== 'wait' && st !== 'sent') return;
    refrTimer = setTimeout(async () => {
      const user = fb?.a?.currentUser;
      if (!user) return;
      const next = await loadRefresh(await user.getIdToken());
      if (next) refr = next;
      if (refrState() === 'done') await load();
      else render();
      watchRefresh();
    }, 20000);
  }
  async function requestRefresh() {
    const user = fb?.a?.currentUser;
    if (!user || !refr || !/^[A-Z]$/.test(CART || '')) return;
    try {
      const token = await user.getIdToken();
      const name = `projects/${data.login.projectId}/databases/(default)/documents/refresh/${CART}`;
      // 時間由 Firebase 伺服器填（規則要求 requestedAt＝伺服器時間）
      const r = await fetch(fsUrl(':commit'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ writes: [{ update: { name, fields: {} }, updateMask: { fieldPaths: [] },
          updateTransforms: [{ fieldPath: 'requestedAt', setToServerValue: 'REQUEST_TIME' }] }] }),
      });
      if (!r.ok) throw new Error(r.status === 403 ? `${REFR_GAP_MIN} 分鐘內只能按一次` : `HTTP ${r.status}`);
      toast(`已送出：監控電腦會請 ${CART} 車的 iPad 回報`);
      refr = (await loadRefresh(token)) || refr;
    } catch (err) {
      toast(`沒送出（${err.message}）`);
    }
    render();
    watchRefresh();
  }

  // ── 💬 回報網站問題（2026-12-09，照 3 寶 RPG 的回報鈕）────────────
  // 右邊的小圖示：按下去先把「現在看到的畫面」截圖，再寫一句哪裡怪怪的就送出。
  // 會一起附上：哪一頁、哪一台車、哪一個分頁、點開的是哪一台 iPad、螢幕大小、瀏覽器、資料時間、頁面版本、最近的程式錯誤。
  // 只有登入的老師看得到這顆鈕、送得出去（12/9 管理員決定；Firebase 規則 isViewer()），會附上登入帳號。
  // 存在 Firebase 的 feedback/{編號}，只有管理員和監控電腦讀得到（規則在 scripts\firebase\firestore.rules）；
  // 監控電腦每 30 分鐘用 scripts\read_feedback.py 把新回報抓下來，存成「網站回報」資料夾裡的清單網頁。
  // 用 html2canvas-pro（原版 html2canvas 看不懂這頁用的 color-mix() 這類新式顏色，會整個截圖失敗）
  const H2C_LIB = 'https://cdn.jsdelivr.net/npm/html2canvas-pro@2.6.6/dist/html2canvas-pro.min.js';
  const H2C_SRI = 'sha384-6qZO6lryREJ+dPJtvG/S58G/8Jm3fc7nfePtV+qTf0t/8rQ5w2BoZQKibkUPIDki';
  const FB_SHOT_MAX = 280000; // 截圖最大字數（Firebase 規則要求 300000 以內）
  const FB_KINDS = [
    ['bug', '畫面壞掉、按了沒反應'],
    ['data', '電量或狀態跟實際不一樣'],
    ['confused', '看不懂、不知道怎麼用'],
    ['idea', '我有建議'],
  ];
  const PAGE_VER = (document.currentScript?.src.match(/[?&]v=([^&]+)/) || [])[1] || '';
  const fbErrs = [];
  const fbErr = (s) => { fbErrs.push(String(s).slice(0, 200)); if (fbErrs.length > 5) fbErrs.shift(); };
  window.addEventListener('error', (e) => fbErr(`${e.message} @${(e.filename || '').split('/').pop()}:${e.lineno}`));
  window.addEventListener('unhandledrejection', (e) => fbErr(`promise: ${e.reason?.message || e.reason}`));
  let fbBox = null; // 回報視窗（第一次按才建立）
  let fbCap = null; // { ctx, pending, image }
  let fbBusy = false;
  let h2cLoading = null;

  function fbButton() {
    if (document.getElementById('fb-btn')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'fb-btn';
    b.className = 'fb-btn';
    b.dataset.act = 'fb-open';
    b.setAttribute('aria-label', '回報網站問題');
    b.title = '回報網站問題（會附上現在的畫面）';
    b.textContent = '💬';
    b.hidden = true;
    document.body.appendChild(b);
  }
  // 登入的老師才顯示（每次重畫都跟著登入狀態）
  function fbSync() {
    const b = document.getElementById('fb-btn');
    if (b) b.hidden = auth.state !== 'in';
    if (auth.state !== 'in' && fbBox && !fbBox.hidden && !fbBusy) fbClose();
    fbAdminCheck();
  }

  const h2cFn = () => { const m = window.html2canvas; return typeof m === 'function' ? m : m?.default || m?.html2canvas || null; };
  function h2cLoad() {
    if (h2cFn()) return Promise.resolve(h2cFn());
    if (!h2cLoading) {
      h2cLoading = new Promise((ok, bad) => {
        const s = document.createElement('script');
        s.src = H2C_LIB;
        s.integrity = H2C_SRI;
        s.crossOrigin = 'anonymous';
        s.onload = () => (h2cFn() ? ok(h2cFn()) : bad(new Error('截圖程式載入失敗')));
        s.onerror = () => { h2cLoading = null; s.remove(); bad(new Error('截圖程式載入失敗')); };
        document.head.appendChild(s);
      });
    }
    return h2cLoading;
  }

  // 只截現在螢幕上看得到的範圍；回報鈕和回報視窗不入鏡
  async function fbShot() {
    const h2c = await h2cLoad();
    const w = window.innerWidth, h = window.innerHeight;
    const canvas = await h2c(document.body, {
      x: window.scrollX, y: window.scrollY, width: w, height: h, scrollX: window.scrollX, scrollY: window.scrollY,
      windowWidth: document.documentElement.clientWidth, windowHeight: h,
      scale: Math.min(1.25, 1360 / Math.max(w, h)),
      backgroundColor: getComputedStyle(document.body).backgroundColor || '#f2f2f7',
      logging: false, imageTimeout: 2500,
      ignoreElements: (el) => ['fb-btn', 'fb-box', 'fb-admin', 'fb-admin-box', 'toast'].includes(el.id),
      // 複製出來的畫面會從頭播進場動畫（一開始是透明的），截到一片空白：截圖用的那份把動畫全部關掉，直接是播完的樣子
      onclone: (doc) => {
        const st = doc.createElement('style');
        st.textContent = '*,*::before,*::after{animation:none!important;transition:none!important}';
        doc.head.appendChild(st);
      },
    });
    for (const q of [0.82, 0.68, 0.54, 0.4, 0.28]) {
      const jpg = canvas.toDataURL('image/jpeg', q);
      if (jpg.length <= FB_SHOT_MAX && jpg.startsWith('data:image/jpeg;base64,')) return jpg;
    }
    throw new Error('截圖太大');
  }

  function fbContext() {
    const d = picked != null ? list[picked] : null;
    const ctx = {
      page: location.pathname + location.hash,
      cart: CART || '首頁',
      view: view === 'usage' ? `KPI 使用率（${uPeriod}）` : view === 'real' ? `實際使用率（${uPeriod}）` : '電量',
      device: d?.code || '',
      size: `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio || 1}`,
      browser: (navigator.userAgent || '').slice(0, 200),
      theme: isDark() ? '深色' : '淺色',
      login: auth.state === 'in' ? '已登入' : '沒登入',
      dataAt: data?.generatedAt || '',
      ver: PAGE_VER,
      errors: fbErrs.join(' ｜ '),
    };
    // 每欄的長度上限跟 Firebase 規則的 okCtx() 一樣（2026-12-14），超過的截掉，免得整則回報被規則擋下
    const max = { page: 500, cart: 20, view: 60, device: 40, size: 40, browser: 200, theme: 10, login: 10, dataAt: 40, ver: 40, errors: 1200 };
    return Object.fromEntries(Object.entries(ctx).filter(([, v]) => v).map(([k, v]) => [k, String(v).slice(0, max[k] || 40)]));
  }

  function fbOpen() {
    if (fbBusy) return;
    const cap = { ctx: fbContext(), pending: true, image: null };
    fbCap = cap;
    // 先截圖再開視窗，視窗才不會入鏡
    fbShot().then((img) => { if (fbCap === cap) { cap.image = img; cap.pending = false; fbFill(); } },
      (err) => { fbErr(`截圖：${err.message}`); if (fbCap === cap) { cap.pending = false; fbFill(); } });
    if (!fbBox) {
      fbBox = document.createElement('div');
      fbBox.id = 'fb-box';
      fbBox.className = 'fb-ov';
      fbBox.hidden = true;
      fbBox.innerHTML = `<div class="fb-sheet" role="dialog" aria-modal="true" aria-labelledby="fb-title">
        <div class="fb-head"><label id="fb-title" for="fb-text">網站哪裡怪怪的？</label>
          <button type="button" class="glass icon fb-x" data-act="fb-close" aria-label="關閉">${ICON.close}</button></div>
        <div class="fb-shot"></div>
        <textarea id="fb-text" maxlength="1000" rows="3" placeholder="例如：C 車 05 號明明插著充電，這裡卻一直顯示沒回報"></textarea>
        <label class="fb-kind">問題類型<select id="fb-kind">${FB_KINDS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label>
        <p class="fb-note">會一起附上這張截圖、現在在哪一頁、用什麼裝置和你的登入帳號；只有資訊組看得到。</p>
        <p class="fb-err" role="alert" hidden></p>
        <button type="button" class="fb-send" data-act="fb-send">送出回報</button>
      </div>`;
      document.body.appendChild(fbBox);
      fbBox.addEventListener('click', (e) => { if (e.target === fbBox && !fbBusy) fbClose(); });
      fbBox.addEventListener('input', fbFill);
      fbBox.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !fbBusy) fbClose(); });
    }
    fbBox.querySelector('#fb-text').value = '';
    fbBox.querySelector('#fb-kind').value = 'bug';
    fbBox.querySelector('.fb-err').hidden = true;
    fbFill();
    // 等截圖程式把畫面複製好（同一個畫格裡）才顯示視窗
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (fbCap !== cap) return;
      fbBox.hidden = false;
      fbBox.querySelector('#fb-text').focus({ preventScroll: true });
    }));
  }

  function fbFill() {
    if (!fbBox || !fbCap) return;
    const shot = fbBox.querySelector('.fb-shot');
    const want = fbCap.pending ? 'pending' : fbCap.image ? 'img' : 'none';
    if (shot.dataset.state !== want) {
      shot.dataset.state = want;
      shot.innerHTML = want === 'img' ? `<img src="${fbCap.image}" alt="現在畫面的截圖"><span>已附上現在的畫面</span>`
        : `<span>${want === 'pending' ? '正在截圖…' : '這次截不到圖，還是可以只寫文字送出'}</span>`;
    }
    const btn = fbBox.querySelector('.fb-send');
    btn.disabled = fbBusy || fbCap.pending || !fbBox.querySelector('#fb-text').value.trim();
    btn.textContent = fbBusy ? '送出中…' : fbCap.pending ? '等截圖好…' : '送出回報';
  }

  function fbClose() {
    fbCap = null;
    if (fbBox) fbBox.hidden = true;
    document.getElementById('fb-btn')?.focus({ preventScroll: true });
  }

  async function fbSend() {
    if (!fbBox || !fbCap || fbBusy || fbCap.pending) return;
    const text = fbBox.querySelector('#fb-text').value.trim().slice(0, 1000);
    if (!text) return;
    const errEl = fbBox.querySelector('.fb-err');
    errEl.hidden = true;
    fbBusy = true;
    fbFill();
    try {
      if (!data?.login?.projectId || !data.login.apiKey) throw new Error('這個網站還沒設定回報');
      const s = (v) => ({ stringValue: String(v) });
      const ctx = Object.fromEntries(Object.entries(fbCap.ctx).map(([k, v]) => [k, s(v)]));
      const fields = { kind: s(fbBox.querySelector('#fb-kind').value), text: s(text), ctx: { mapValue: { fields: ctx } }, status: s('open') };
      if (fbCap.image) fields.shot = s(fbCap.image);
      const user = auth.state === 'in' ? fb?.a?.currentUser : null;
      if (!user?.email) throw new Error('要先用學校 Google 帳號登入');
      // 附上登入帳號，方便資訊組回頭問（規則要求跟登入帳號一致）
      fields.who = s(user.email);
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` };
      const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      const name = `projects/${data.login.projectId}/databases/(default)/documents/feedback/${id}`;
      const r = await fetch(`${fsUrl(':commit')}?key=${encodeURIComponent(data.login.apiKey)}`, {
        method: 'POST', headers,
        body: JSON.stringify({ writes: [{ update: { name, fields }, currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] }] }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      fbBusy = false;
      fbClose();
      toast('收到了，謝謝！資訊組會看到你在哪裡遇到問題');
      if (Array.isArray(fbAdmin)) fbAdminLoad();
    } catch (err) {
      errEl.textContent = `沒送出去（${err.message}），請檢查網路後再按一次`;
      errEl.hidden = false;
    } finally {
      fbBusy = false;
      fbFill();
    }
  }

  // ── 📥 回報後台（2026-12-09）：只有管理員看得到 ───────────────
  // 網頁裡不寫管理員是誰：登入後試著讀一次 feedback，Firebase 規則讓讀得到的（isAdmin）才顯示 📥，其他老師讀不到就不顯示。
  // 平常只讀「還沒處理」的、而且不含截圖（省流量）；按「看截圖」才單獨讀那一則的截圖；「標成已處理」直接改 Firebase。
  const FB_KIND_NAME = Object.fromEntries(FB_KINDS);
  const FB_CTX_NAME = [['page', '頁面'], ['cart', '車'], ['view', '分頁'], ['device', '點開的平板'], ['dataAt', '資料時間'],
    ['size', '螢幕'], ['theme', '外觀'], ['ver', '頁面版本'], ['browser', '瀏覽器'], ['errors', '程式錯誤']];
  let fbAdmin = null; // null＝還沒試；false＝不是管理員；[]＝回報清單
  let fbAdminAll = false; // 也顯示已處理的
  let fbAdminBusy = false;
  let fbAdminBox = null;
  const fbShots = {}; // 編號 → 截圖（看過的才有）

  const fsVal = (v) => (v == null ? '' : 'stringValue' in v ? v.stringValue : 'timestampValue' in v ? v.timestampValue
    : 'mapValue' in v ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fsVal(x)])) : '');
  const twTime = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '');

  async function fbAdminLoad() {
    const user = auth.state === 'in' ? fb?.a?.currentUser : null;
    if (!user || fbAdminBusy) return;
    fbAdminBusy = true;
    try {
      const q = { from: [{ collectionId: 'feedback' }],
        select: { fields: ['kind', 'text', 'ctx', 'status', 'createdAt', 'who', 'doneAt'].map((f) => ({ fieldPath: f })) } };
      if (!fbAdminAll) q.where = { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'open' } } };
      const r = await fetch(fsUrl(':runQuery'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ structuredQuery: q }),
      });
      if (r.status === 403) { fbAdmin = false; return; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      fbAdmin = (await r.json()).filter((x) => x.document).map((x) => ({
        id: x.document.name.split('/').pop(),
        ...Object.fromEntries(Object.entries(x.document.fields || {}).map(([k, v]) => [k, fsVal(v)])),
      })).sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || String(b.createdAt).localeCompare(String(a.createdAt)));
    } catch (err) {
      if (fbAdminBox && !fbAdminBox.hidden) toast(`讀不到回報（${err.message}）`);
    } finally {
      fbAdminBusy = false;
      fbAdminSync();
    }
  }

  function fbAdminSync() {
    let b = document.getElementById('fb-admin');
    const show = auth.state === 'in' && Array.isArray(fbAdmin);
    if (!b && show) {
      b = document.createElement('button');
      b.type = 'button';
      b.id = 'fb-admin';
      b.className = 'fb-btn fb-admin';
      b.dataset.act = 'fb-admin';
      b.title = '網站回報（只有管理員看得到）';
      document.body.appendChild(b);
    }
    if (b) {
      b.hidden = !show;
      const n = show ? fbAdmin.filter((x) => x.status === 'open').length : 0;
      b.innerHTML = `📥${n ? `<b>${n}</b>` : ''}`;
      b.setAttribute('aria-label', `網站回報，未處理 ${n} 則`);
    }
    if (!show && fbAdminBox && !fbAdminBox.hidden) fbAdminBox.hidden = true;
    if (fbAdminBox && !fbAdminBox.hidden) fbAdminFill();
  }

  // 登入狀態改變時呼叫：登入了就試一次，登出就清掉
  function fbAdminCheck() {
    if (auth.state !== 'in') { fbAdmin = null; fbAdminSync(); return; }
    if (fbAdmin === null) { fbAdmin = undefined; fbAdminLoad(); return; } // undefined＝讀取中，避免重畫時一直重讀
    fbAdminSync();
  }

  function fbAdminOpen() {
    if (!fbAdminBox) {
      fbAdminBox = document.createElement('div');
      fbAdminBox.id = 'fb-admin-box';
      fbAdminBox.className = 'fb-ov';
      fbAdminBox.innerHTML = `<div class="fb-sheet fb-adm" role="dialog" aria-modal="true" aria-labelledby="fb-adm-title">
        <div class="fb-head"><h2 id="fb-adm-title">網站回報</h2>
          <button type="button" class="glass icon fb-x" data-act="fb-admin-close" aria-label="關閉">${ICON.close}</button></div>
        <div class="fb-adm-bar"><label><input type="checkbox" data-act="fb-admin-all"> 也顯示已處理的</label>
          <button type="button" class="fb-mini" data-act="fb-admin-reload">重新整理</button></div>
        <div class="fb-adm-list"></div></div>`;
      document.body.appendChild(fbAdminBox);
      fbAdminBox.addEventListener('click', (e) => { if (e.target === fbAdminBox) fbAdminBox.hidden = true; });
      fbAdminBox.addEventListener('keydown', (e) => { if (e.key === 'Escape') fbAdminBox.hidden = true; });
    }
    fbAdminBox.hidden = false;
    fbAdminFill();
    fbAdminLoad();
    fbAdminBox.querySelector('.fb-x').focus({ preventScroll: true });
  }

  function fbAdminFill() {
    const box = fbAdminBox?.querySelector('.fb-adm-list');
    if (!box) return;
    fbAdminBox.querySelector('[data-act="fb-admin-all"]').checked = fbAdminAll;
    const items = Array.isArray(fbAdmin) ? fbAdmin : [];
    const n = items.filter((x) => x.status === 'open').length;
    fbAdminBox.querySelector('#fb-adm-title').textContent = `網站回報：未處理 ${n} 則${fbAdminAll ? `，共 ${items.length} 則` : ''}`;
    if (!items.length) {
      box.innerHTML = `<p class="fb-note">${fbAdminBusy ? '讀取中…' : fbAdminAll ? '還沒有回報。' : '沒有未處理的回報 🎉'}</p>`;
      return;
    }
    box.innerHTML = items.map((x) => {
      const ctx = x.ctx || {};
      const rows = FB_CTX_NAME.filter(([k]) => ctx[k]).map(([k, t]) => `<tr><th>${t}</th><td>${esc(ctx[k])}</td></tr>`).join('');
      const shot = fbShots[x.id];
      return `<article class="fb-item${x.status === 'open' ? '' : ' done'}">
        <header><b>${esc(twTime(x.createdAt))}</b><span class="fb-tag">${esc(FB_KIND_NAME[x.kind] || x.kind || '')}</span>
          ${x.status === 'open' ? '' : `<span class="fb-tag ok">已處理 ${esc(twTime(x.doneAt))}</span>`}<span class="fb-who">${esc(x.who || '')}</span></header>
        <p class="fb-msg">${esc(x.text || '')}</p>
        ${shot ? `<a href="${esc(shot)}" target="_blank" rel="noopener"><img class="fb-img" src="${esc(shot)}" alt="回報時的畫面"></a>`
          : shot === '' ? '<p class="fb-note">這則沒有截圖</p>'
            : `<button type="button" class="fb-mini" data-act="fb-admin-shot" data-id="${esc(x.id)}">看截圖</button>`}
        <details><summary>在哪裡、用什麼裝置</summary><table>${rows}</table></details>
        ${x.status === 'open' ? `<button type="button" class="fb-mini fb-ok" data-act="fb-admin-done" data-id="${esc(x.id)}">標成已處理</button>` : ''}
      </article>`;
    }).join('');
  }

  async function fbAdminDoc(id, method, body, mask) {
    const user = fb?.a?.currentUser;
    if (!user) throw new Error('要先登入');
    const r = await fetch(`${fsUrl(`/feedback/${encodeURIComponent(id)}`)}?${mask}`, {
      method, headers: { Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  async function fbAdminShot(id, btn) {
    btn.disabled = true;
    btn.textContent = '讀取中…';
    try {
      const d = await fbAdminDoc(id, 'GET', null, 'mask.fieldPaths=shot');
      const s = d.fields?.shot?.stringValue || '';
      // 12/14 資安檢查：截圖和文件編號是別人送來的資料，放進網頁前一定要跳脫（上面 fbAdminFill 的 esc），
      // 這裡再整串比對，只收「JPEG 的 base64」；原本只看開頭，後面接引號就能在管理員的畫面塞進程式
      fbShots[id] = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s) ? s : '';
    } catch (err) { toast(`讀不到截圖（${err.message}）`); }
    fbAdminFill();
  }

  async function fbAdminDone(id, btn) {
    btn.disabled = true;
    try {
      const now = new Date().toISOString();
      await fbAdminDoc(id, 'PATCH', { fields: { status: { stringValue: 'done' }, doneAt: { timestampValue: now } } },
        'updateMask.fieldPaths=status&updateMask.fieldPaths=doneAt&currentDocument.exists=true');
      const x = fbAdmin.find((y) => y.id === id);
      if (x) { x.status = 'done'; x.doneAt = now; }
      if (!fbAdminAll) fbAdmin = fbAdmin.filter((y) => y.id !== id);
      toast('已標成已處理');
    } catch (err) { toast(`沒改成（${err.message}）`); btn.disabled = false; }
    fbAdminSync();
  }

  // ── Google 登入與登入後的名單 ─────────────────────────────
  const remember = (on) => {
    try { if (on) localStorage.setItem(LOGIN_KEY, '1'); else localStorage.removeItem(LOGIN_KEY); } catch { /* 無痕模式等 */ }
  };
  const remembered = () => { try { return localStorage.getItem(LOGIN_KEY) === '1'; } catch { return false; } };

  // 登入程式的兩個檔：按下登入、或之前登入過，就先開始抓（不等 Google 視窗關掉、電量資料讀完才抓）
  let fbFiles = null;
  function fbImport() {
    if (!fbFiles) {
      fbFiles = Promise.all([import(`${FB_BASE}firebase-app.js`), import(`${FB_BASE}firebase-auth.js`)])
        .catch((err) => { fbFiles = null; throw err; });
    }
    return fbFiles;
  }
  // 先跟登入要用的網站連好線（學校 DNS 有時給國外的主機，光連線就要 0.5 秒左右）
  function preconnect(hosts) {
    for (const h of hosts) {
      const l = document.createElement('link');
      l.rel = 'preconnect';
      l.href = `https://${h}.googleapis.com`;
      l.crossOrigin = 'anonymous';
      document.head.appendChild(l);
      setTimeout(() => l.remove(), 10000);
    }
  }

  function fbLoad() {
    if (fb) return Promise.resolve(fb);
    if (!fbLoading) {
      fbLoading = fbImport()
        .then(([appMod, A]) => {
          const app = appMod.initializeApp(data.login);
          // 有 googleClientId 時用 Google 自己的視窗登入，用不到 Firebase 的彈出視窗元件：getAuth 在手機上每次都會先載入它，
          // 多等約 1 秒（12/15 實測）。記住登入的方式跟 getAuth 一樣，原本登入的老師不用重新登入
          const a = data.login.googleClientId
            ? A.initializeAuth(app, { persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence, A.browserSessionPersistence] })
            : A.getAuth(app);
          a.languageCode = 'zh-TW';
          fb = { a, A };
          A.onAuthStateChanged(a, onUser);
          return fb;
        })
        .catch((err) => { fbLoading = null; throw err; });
    }
    return fbLoading;
  }

  function parseCarts(doc) {
    const out = {};
    const f = doc?.fields?.carts?.mapValue?.fields || {};
    for (const [k, v] of Object.entries(f)) {
      const g = v?.mapValue?.fields || {};
      if (/^[A-Z]$/.test(k)) out[k] = { keeper: String(g.keeper?.stringValue || ''), place: String(g.place?.stringValue || '') };
    }
    return out;
  }

  // 上課使用試辦：只有管理員讀得到（安全規則），其他帳號回 403 就當作沒有
  async function loadClassUse(token) {
    try {
      const r = await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(data.login.projectId)}/databases/(default)/documents/private/classUse`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (!r.ok) return null;
      const f = (await r.json())?.fields || {};
      const carts = {};
      for (const [k, v] of Object.entries(f.carts?.mapValue?.fields || {})) {
        if (!/^[A-Z]$/.test(k)) continue;
        carts[k] = {};
        for (const [code, a] of Object.entries(v?.mapValue?.fields || {})) {
          const [n, drop] = (a?.arrayValue?.values || []).map((x) => Number(x?.integerValue) || 0);
          carts[k][code] = { n: n || 0, drop: drop || 0 };
        }
      }
      return { date: String(f.date?.stringValue || ''), minDrop: Number(f.minDrop?.integerValue) || 5, carts };
    } catch {
      return null;
    }
  }

  // 實際使用率（估計）：只有管理員讀得到（安全規則），其他帳號回 403 就當作沒有
  async function loadRealUse(token) {
    try {
      const r = await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(data.login.projectId)}/databases/(default)/documents/private/realUse`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (!r.ok) return null;
      const f = (await r.json())?.fields || {};
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(f.from?.stringValue || ''));
      if (!m) return null;
      const nums = (t) => String(t || '').split(' ').filter(Boolean).map(Number).filter(Number.isInteger);
      const d = {};
      for (const [code, v] of Object.entries(f.d?.mapValue?.fields || {})) {
        const [u, sn] = String(v?.stringValue || '').split('|');
        d[code] = { u: nums(u), s: nums(sn) };
      }
      return { from: Date.UTC(+m[1], +m[2] - 1, +m[3]) - TW_MS, fromText: `${+m[2]}/${+m[3]}`, minDrop: Number(f.minDrop?.integerValue) || 5, d };
    } catch {
      return null;
    }
  }

  let signing = false; // 正在用 Google 給的授權登入
  let userSeq = 0; // 登入狀態每變一次就加一：讀到一半登出或換人，舊的結果就不要再寫進畫面
  async function onUser(user) {
    if (!user && signing) return; // 登入程式剛載好會先回報一次「沒有人登入」，這時其實正在登入，不要把「登入中…」改回登入按鈕
    const seq = ++userSeq;
    if (!user) {
      priv = null;
      cls = null;
      real = null;
      refr = null;
      wantReal = false;
      auth = { state: 'out', email: '', msg: auth.msg };
      remember(false);
      render();
      return;
    }
    auth = { state: 'busy', email: user.email || '', msg: '' };
    render();
    try {
      const token = await user.getIdToken();
      // 四份同時讀（12/15：以前一份讀完才讀下一份）；這三份讀不到都回 null，不會出錯
      const more = Promise.all([loadClassUse(token), loadRealUse(token), loadRefresh(token)]);
      const r = await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(data.login.projectId)}/databases/(default)/documents/private/carts`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      const doc = r.ok ? await r.json() : null;
      if (seq !== userSeq) return;
      if (r.status === 403) {
        // 不是學校帳號（2026-12-14 資安檢查）：不讓校外的 email 留在 Firebase 的使用者清單 → 刪掉剛建立的登入紀錄（刪不掉就登出），
        // 畫面回到「用學校 Google 帳號登入」並寫是哪個帳號被擋；之後 onUser(null) 會保留這段訊息
        priv = null;
        remember(false);
        auth = { state: 'out', email: '', msg: `${user.email || '這個帳號'} 不是學校帳號，看不到保管老師與地點。請改用學校 Google 帳號登入。` };
        render();
        try { await user.delete(); } catch { await fb.A.signOut(fb.a).catch(() => {}); }
        return;
      } else if (r.status === 404) {
        priv = {};
        auth.state = 'in';
      } else if (!r.ok) {
        throw new Error(`HTTP ${r.status}`);
      } else {
        priv = parseCarts(doc);
        auth.state = 'in';
        remember(true);
      }
      render(); // 名單一到就先顯示，不等另外三份
      const was = [cls, real, refr];
      const got = await more;
      if (seq !== userSeq) return;
      [cls, real, refr] = got;
      watchRefresh();
      if (!real) wantReal = false;
      if (got.some((x, i) => x !== was[i])) render(); // 一般老師在首頁三份都沒有，不用再重畫
      return;
    } catch (err) {
      if (seq !== userSeq) return;
      priv = null;
      cls = null;
      real = null;
      refr = null;
      auth = { state: 'out', email: '', msg: `讀不到名單（${err.message}），請稍後再試。` };
    }
    wantReal = false;
    render();
  }

  // 有 googleClientId 時改用 Google 自己的登入視窗（Google Identity Services）：整個登入都在這個網頁完成，
  // 不經過 firebaseapp.com，iPhone 的 Chrome、Safari 才不會出現「missing initial state」。
  // 需要在 Google Cloud 主控台把這個網站加進該 OAuth 用戶端的「已授權的 JavaScript 來源」。
  const GIS_LIB = 'https://accounts.google.com/gsi/client';
  let gisLoading = null;
  let gisClient = null;
  const gisReady = () => Boolean(window.google?.accounts?.oauth2);
  function gisLoad() {
    if (gisReady()) return Promise.resolve();
    if (!gisLoading) {
      gisLoading = new Promise((ok, bad) => {
        const s = document.createElement('script');
        s.src = GIS_LIB;
        s.async = true;
        s.onload = ok;
        s.onerror = () => { gisLoading = null; bad(new Error('Google 登入程式載入失敗')); };
        document.head.appendChild(s);
      });
    }
    return gisLoading;
  }
  // 登入視窗一定要在「按下按鈕的當下」打開（不然會被擋），所以登入按鈕出現時就先把 Google 登入程式載好
  function prepLogin() {
    if (data?.login?.googleClientId && !IN_APP && auth.state !== 'in' && auth.state !== 'busy') gisLoad().catch(() => {});
  }
  function loginGoogle() {
    if (!gisReady()) {
      auth.msg = '登入程式還在載入，請稍等一下再按一次。';
      render();
      gisLoad().then(() => { auth.msg = ''; render(); }, (err) => { auth.msg = `${err.message}，請檢查網路後重新整理。`; render(); });
      return;
    }
    if (!gisClient) {
      gisClient = window.google.accounts.oauth2.initTokenClient({
        client_id: data.login.googleClientId,
        scope: 'openid email profile',
        prompt: 'select_account',
        callback: onGoogleToken,
        error_callback: (e) => {
          if (e?.type === 'popup_closed') return;
          auth.msg = e?.type === 'popup_failed_to_open' ? '瀏覽器擋住了登入視窗，請允許彈出式視窗後再按一次。' : `登入失敗（${e?.type || e?.message || '不明原因'}）。`;
          render();
        },
      });
    }
    gisClient.requestAccessToken();
  }
  async function onGoogleToken(resp) {
    if (!resp || resp.error || !resp.access_token) {
      auth.msg = !resp || resp.error === 'access_denied' ? '' : `登入失敗（${resp.error || '沒有拿到授權'}）。`;
      render();
      return;
    }
    auth = { state: 'busy', email: '', msg: '' };
    signing = true;
    preconnect(['identitytoolkit', 'firestore']);
    render();
    try {
      const { a, A } = await fbLoad();
      await A.signInWithCredential(a, A.GoogleAuthProvider.credential(null, resp.access_token)); // 之後 onUser 會讀名單
    } catch (err) {
      const code = err?.code || '';
      auth = { state: 'out', email: '', msg: code === 'auth/network-request-failed' ? '網路連不上，請稍後再試。' : `登入失敗（${code || err.message}）。` };
      render();
    } finally {
      signing = false;
    }
  }

  function login() {
    auth.msg = '';
    if (data.login.googleClientId) {
      loginGoogle(); // 不能先 await 其他東西，登入視窗要在按下的當下打開
      fbImport().catch(() => {}); // 老師選帳號的時候先把登入程式抓好；抓不到的話，選完帳號會再抓一次
      return;
    }
    loginPopup();
  }

  async function loginPopup() {
    try {
      const { a, A } = await fbLoad();
      const p = new A.GoogleAuthProvider();
      p.setCustomParameters({ prompt: 'select_account' });
      await A.signInWithPopup(a, p);
    } catch (err) {
      const code = err?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
      auth.msg = code === 'auth/popup-blocked' ? '瀏覽器擋住了登入視窗，請允許彈出式視窗後再按一次。'
        : code === 'auth/network-request-failed' ? '網路連不上，請稍後再試。'
          : `登入失敗（${code || err.message}）。`;
      render();
    }
  }

  async function logout() {
    userSeq += 1;
    remember(false);
    priv = null;
    cls = null;
    refr = null;
    clearTimeout(refrTimer);
    auth = { state: 'out', email: '', msg: '' };
    if (fb) await fb.A.signOut(fb.a);
    render();
  }

  // 所有按鈕都用 data-act 分辨（登入卡片在側邊欄和內容各有一份，不能用 id）
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const act = t.closest('[data-act]')?.dataset.act;
    const pickBtn = t.closest('button[data-i]');
    // 回報鈕要在收起小視窗之前處理：截圖才拍得到點開的那一台
    if (act === 'fb-open') { if (auth.state === 'in') fbOpen(); return; }
    if (act === 'fb-close') { if (!fbBusy) fbClose(); return; }
    if (act === 'fb-send') { fbSend(); return; }
    if (act === 'fb-admin') { fbAdminOpen(); return; }
    if (act === 'fb-admin-close') { fbAdminBox.hidden = true; return; }
    if (act === 'fb-admin-reload') { fbAdminLoad(); return; }
    if (act === 'fb-admin-all') { fbAdminAll = t.checked; fbAdminLoad(); return; }
    if (act === 'fb-admin-shot') { fbAdminShot(t.dataset.id, t); return; }
    if (act === 'fb-admin-done') { fbAdminDone(t.dataset.id, t); return; }
    // 點小視窗以外的地方就收起來（點別台會直接換成那一台）
    if (pop && !pop.hidden && !t.closest('#pop') && !pickBtn) closePick(false);
    if (act === 'login') { login(); return; }
    if (act === 'logout') { logout(); return; }
    if (act === 'qr') { openQr(); return; }
    if (act === 'pop-close') { closePick(true); return; }
    if (act === 'print') { printSheet(); return; }
    if (act === 'copy') { copyList(); return; }
    if (act === 'refresh') { requestRefresh(); return; }
    if (act === 'hist') {
      histDays = Number(t.closest('[data-act]').dataset.days) || 3;
      if (pop && !pop.hidden) {
        fillPick(pop);
        refit();
        pop.querySelector(`[data-act="hist"][data-days="${histDays}"]`)?.focus({ preventScroll: true });
      }
      return;
    }
    if (act === 'reload') { $('#app').innerHTML = '<p class="msg">讀取電量資料中…</p>'; load(); return; }
    if (act === 'theme') { setTheme(!isDark()); return; }
    if (t.closest('.qr-close') || t.id === 'qr-big') { closeQr(); return; }
    const tab = t.closest('[data-view]');
    if (tab) { setView(tab.dataset.view); return; }
    const per = t.closest('[data-period]');
    if (per) {
      setView(view === 'real' ? 'real' : 'usage', false, per.dataset.period);
      document.querySelector(`[data-period="${per.dataset.period}"]`)?.focus();
      return;
    }
    if (pickBtn) openPick(Number(pickBtn.dataset.i), e.detail === 0, pickBtn);
  });

  async function load() {
    try {
      const r = await fetch(`${ROOT}data.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const first = !data;
      data = await r.json();
      // 之前登入過：載入登入程式，它會自己恢復登入狀態並讀名單（馬上會再重畫一次，所以不播進場，免得播到一半被切掉）；
      // 先寫「登入中…」，不要先出現登入按鈕，老師會以為要重新登入
      const restoring = first && data.login && remembered();
      if (restoring) auth = { state: 'busy', email: '', msg: '' };
      render();
      if (first) $('#app').removeAttribute('aria-live'); // 12/14：只有「讀取中 → 讀到了」那一次要報讀；之後每 5 分鐘重畫不要整頁重念
      if (first && !restoring) intro();
      if (restoring) {
        fbLoad().catch(() => {
          remember(false);
          auth = { state: 'out', email: '', msg: '登入程式載入失敗，請檢查網路後重新整理。' };
          render();
        });
      }
    } catch (err) {
      if (!data) $('#app').innerHTML = `<p class="msg err" role="alert">讀不到電量資料（${esc(err.message)}）。請確認網路有連上，再按一次。<br><button type="button" class="glass" data-act="reload">再試一次</button></p>`;
    }
  }
  if (remembered()) {
    fbImport().catch(() => {}); // 失敗的話 fbLoad 會再試，再不行才顯示訊息
    preconnect(['identitytoolkit', 'securetoken', 'firestore']);
  }
  load();
  fbButton();
  setInterval(load, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && data) load(); });
})();
