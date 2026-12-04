/* ------------------------------------------------------------------
 * patch/268-plugin-runtime.js — 插件运行时（API v1）
 *
 * 这一层只做「代码怎么安全地跑起来」，不画插件市场的界面（270 之前的
 * 269-plugin-ui.js 负责）。对外只暴露一个 window.XCLPluginHost，界面
 * 按规范里的签名调用；插件侧只拿到一个 xcl 对象。
 *
 * 四条底线：
 *   1. 插件代码不落盘：每次启用都从云端现拉，跑在内存里；localStorage
 *      只存元信息（mc.plugins.state）与本机作者 id。
 *   2. 权限先于能力：没在清单里声明的能力直接抛 [权限不足]，错误进该
 *      插件的日志，不冒泡到启动器。
 *   3. 单个插件坏掉不影响别人：加载 / 定时器 / 事件回调全部 try-catch。
 *   4. 卸载要干净：命令、面板、事件、定时器一并回收，插件存储按前缀清掉。
 * ------------------------------------------------------------------ */
(function () {
  'use strict';

  if (window.__xclPatch268) return;
  window.__xclPatch268 = true;

  var doc = document;
  var root = doc.documentElement;

  var API_VERSION = '1';
  var CLOUD_BASE = 'https://softhub-rj.app.workbuddy.host/.cloud/database/rest/plugin_market';
  var CLOUD_HOST = 'softhub-rj.app.workbuddy.host';
  var CLOUD_KEY = 'wbpk_YXeGEb0WLRXhx4OgdRBAjC_cdQ9oOvOnwffomeoC7Da94j7GtAt9PfY';

  var STATE_KEY = 'mc.plugins.state';
  var AUTHOR_KEY = 'mc.plugins.author';
  var STORE_PREFIX = 'mc.plugin.';
  var MAX_LOGS = 200;
  var EVENTS = ['instance:change', 'launch:start', 'launch:exit', 'account:change', 'theme:change'];

  /* ---------------- 小工具 ---------------- */
  function $(s, r) { return (r || doc).querySelector(s); }
  function msg(e) { return e && e.message ? String(e.message) : String(e); }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function stamp() {
    var d = new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clip(s, n) {
    s = String(s == null ? '' : s);
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  /* ---------------- 本地存储 ---------------- */
  function lsGet(k, d) {
    try {
      var v = localStorage.getItem(k);
      return v === null ? d : v;
    } catch (e) {
      return d;
    }
  }
  function lsSet(k, v) {
    try {
      localStorage.setItem(k, v);
      return true;
    } catch (e) {
      return false;
    }
  }
  function lsRemove(k) {
    try { localStorage.removeItem(k); } catch (e) { /* 忽略 */ }
  }
  function jsonGet(k, d) {
    var raw = lsGet(k, null);
    if (raw === null) return d;
    try {
      var v = JSON.parse(raw);
      return v === null || v === undefined ? d : v;
    } catch (e) {
      return d;
    }
  }

  /* 本机作者 id：第一次发布时生成，之后一直复用。
     它不是账号体系里的身份，只用来在「我提交的插件」里认领自己上传的记录。 */
  function whoami() {
    var id = String(lsGet(AUTHOR_KEY, '') || '');
    if (!/^u-[a-z0-9]{6,}$/.test(id)) {
      id = 'u-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      lsSet(AUTHOR_KEY, id);
    }
    return id;
  }

  /* ---------------- 桥 ---------------- */
  function bridgeOK() {
    return !!(window.FMBridge && typeof window.FMBridge.invoke === 'function' && window.FMBridge.available !== false);
  }
  function invoke(channel, payload) {
    if (!bridgeOK()) return Promise.reject(new Error('桌面版才能使用这个功能'));
    return Promise.resolve(window.FMBridge.invoke(channel, payload || {}));
  }

  /* ---------------- 提示（复用启动器 Toast 容器，不自己造视觉） ---------------- */
  function uiToast(text, kind) {
    var str = String(text == null ? '' : text);
    if (!str) return;
    var wrap = doc.getElementById('toastWrap');
    var el = doc.createElement('div');
    el.className = 'toast m268-t' + (kind ? ' m268-t-' + kind : '');
    el.textContent = str;

    if (wrap) {
      wrap.appendChild(el);
      setTimeout(function () {
        el.classList.add('out');
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 340);
      }, kind === 'err' ? 3400 : 2400);
      return;
    }
    /* 没有 toastWrap（极端降级）时贴一个居中的小条，至少让用户看见 */
    el.style.cssText = 'position:fixed;left:50%;bottom:38px;transform:translateX(-50%);z-index:99999;' +
      'padding:10px 16px;border-radius:999px;background:rgba(20,24,30,.9);color:#fff;font-size:12.5px';
    doc.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 2400);
  }

  /* ---------------- 确认 / 输入框 ---------------- */
  var dlgCssDone = false;
  function injectCss() {
    if (dlgCssDone) return;
    dlgCssDone = true;
    var css = [
      '.m268-mask{position:fixed;inset:0;z-index:9998;background:rgba(8,10,14,.52);',
      '  display:grid;place-items:center;padding:24px;animation:m268Fade .16s ease}',
      '.m268-dlg{width:min(420px,100%);border-radius:var(--r-m);background:var(--panel);',
      '  border:1px solid var(--stroke);box-shadow:0 24px 70px rgba(0,0,0,.28);overflow:hidden}',
      '.m268-dlg h3{margin:0;padding:18px 20px 0;font-size:15px;font-weight:620;color:var(--txt)}',
      '.m268-dlg p{margin:8px 20px 0;font-size:12.5px;line-height:1.7;color:var(--txt-2);white-space:pre-wrap}',
      '.m268-dlg input{display:block;width:calc(100% - 40px);margin:14px 20px 0;height:36px;padding:0 12px;',
      '  border-radius:var(--r-s);border:1px solid var(--stroke);background:var(--panel-2);color:var(--txt);',
      '  font-size:12.5px;font-family:inherit;outline:none}',
      '.m268-dlg input:focus{border-color:var(--accent)}',
      '.m268-foot{display:flex;justify-content:flex-end;gap:8px;padding:16px 20px 18px}',
      '.m268-btn{height:32px;padding:0 16px;border-radius:var(--r-pill);border:1px solid var(--stroke);',
      '  background:transparent;color:var(--txt-2);font-size:12.5px;font-family:inherit;cursor:pointer}',
      '.m268-btn:hover{background:var(--panel-2);color:var(--txt)}',
      '.m268-btn.pri{border-color:var(--accent);background:var(--accent);color:#fff}',
      '.m268-btn.pri.danger{border-color:#d05050;background:#d05050}',
      '.toast.m268-t-ok{color:#3dbb7a}.toast.m268-t-warn{color:#d99a2b}.toast.m268-t-err{color:#d05050}',
      '@keyframes m268Fade{from{opacity:0}to{opacity:1}}'
    ].join('\n');
    var st = doc.createElement('style');
    st.id = 'patch-268-style';
    st.textContent = css;
    (doc.head || doc.documentElement).appendChild(st);
  }

  function uiDialog(opt) {
    injectCss();
    return new Promise(function (resolve) {
      var mask = doc.createElement('div');
      mask.className = 'm268-mask';
      mask.innerHTML =
        '<div class="m268-dlg" role="dialog" aria-modal="true">' +
          '<h3>' + esc(opt.title || '') + '</h3>' +
          (opt.text ? '<p>' + esc(opt.text) + '</p>' : '') +
          (opt.input ? '<input type="text" maxlength="120" placeholder="' + esc(opt.placeholder || '') + '">' : '') +
          '<div class="m268-foot">' +
            '<button type="button" class="m268-btn" data-x="no">' + esc(opt.cancel || '取消') + '</button>' +
            '<button type="button" class="m268-btn pri' + (opt.danger ? ' danger' : '') + '" data-x="ok">' + esc(opt.ok || '确定') + '</button>' +
          '</div>' +
        '</div>';

      var input = mask.querySelector('input');
      if (input) input.value = opt.value || '';

      function close(val) {
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        doc.removeEventListener('keydown', onKey);
        resolve(val);
      }
      function onKey(e) {
        if (e.key === 'Escape') close(opt.input ? null : false);
        else if (e.key === 'Enter' && opt.input) close(input.value.trim() || null);
        else if (e.key === 'Enter') close(true);
      }

      mask.addEventListener('click', function (e) {
        if (e.target === mask) { close(opt.input ? null : false); return; }
        var b = e.target.closest('[data-x]');
        if (!b) return;
        if (b.getAttribute('data-x') === 'no') close(opt.input ? null : false);
        else close(opt.input ? (input.value.trim() || null) : true);
      });
      doc.addEventListener('keydown', onKey);
      doc.body.appendChild(mask);
      setTimeout(function () {
        if (input) { try { input.focus(); } catch (e) { /* 忽略 */ } }
      }, 30);
    });
  }

  /* ---------------- 事件总线（宿主给插件的事件） ---------------- */
  var bus = Object.create(null);
  function onBus(name, cb) {
    (bus[name] || (bus[name] = [])).push(cb);
  }
  function offBus(name, cb) {
    var arr = bus[name];
    if (!arr) return;
    var i = arr.indexOf(cb);
    if (i >= 0) arr.splice(i, 1);
  }
  function emit(name, data) {
    var arr = bus[name];
    if (!arr || !arr.length) return;
    var copy = arr.slice();
    for (var i = 0; i < copy.length; i++) {
      try { copy[i](data); } catch (e) { /* 插件回调异常在包装层已记录 */ }
    }
  }
  function notifyChange() {
    emit('change', { at: Date.now(), installed: host.installed.list() });
  }

  /* ---------------- 云端数据层（PostgREST） ---------------- */
  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }

  function cloud(method, query, body) {
    if (!bridgeOK()) return Promise.reject(new Error('桌面版才能访问插件市场'));
    var headers = { 'Accept': 'application/json', 'x-wb-webapp-access-key': CLOUD_KEY };
    if (body !== undefined && body !== null) headers['Content-Type'] = 'application/json';
    if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
      headers['Prefer'] = 'return=representation';
    }
    return invoke('plugins:fetch', {
      url: CLOUD_BASE + (query || ''),
      method: method,
      headers: headers,
      body: body === undefined || body === null ? '' : JSON.stringify(body),
      timeout: 12000,
      allowHosts: [CLOUD_HOST]
    }).then(function (r) {
      var d = r && r.data ? r.data : null;
      var status = d ? d.status : 0;
      var text = d ? d.text : '';
      var parsed = null;
      if (text) {
        try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
      }
      if (!r || r.ok === false) throw new Error((r && r.error) || '云端连接失败');
      if (status >= 400) {
        var detail = parsed && (parsed.message || parsed.details || parsed.hint);
        var err = new Error(detail ? String(detail) : '云端返回 HTTP ' + status);
        err.status = status;
        throw err;
      }
      return { status: status, body: parsed, text: text };
    }, function (e) {
      throw new Error('云端连接失败：' + msg(e));
    });
  }

  /* 写操作专用：RPC 路径 + 网关拦截的中文提示 */
  function rpcSend(fn, args) {
    if (!bridgeOK()) return Promise.reject(new Error('桌面版才能访问插件市场'));
    return invoke('plugins:fetch', {
      url: 'https://' + CLOUD_HOST + '/.cloud/database/rest/rpc/' + fn,
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'x-wb-webapp-access-key': CLOUD_KEY
      },
      body: JSON.stringify(args || {}),
      timeout: 15000,
      allowHosts: [CLOUD_HOST]
    }).then(function (r) {
      var d = r && r.data ? r.data : null;
      if (!r || r.ok === false) throw new Error((r && r.error) || '云端连接失败');
      var status = d ? d.status : 0;
      if (status >= 400) {
        var err = new Error(status === 403
          ? '代码里有网关会拦截的关键字，请把动态执行改成规范允许的写法'
          : (status === 400 ? '提交内容格式不被云端接受，检查一下字段与代码长度' : '云端返回 HTTP ' + status));
        err.status = status;
        throw err;
      }
      if (!d || !d.text) return null;
      try { return JSON.parse(d.text); } catch (e) { return null; }
    }, function (e) {
      throw new Error('云端连接失败：' + msg(e));
    });
  }

  function normalizeMeta(r) {
    if (!r || !r.id) return null;
    var perms = r.permissions;
    if (typeof perms === 'string') {
      try { perms = JSON.parse(perms); } catch (e) { perms = perms ? perms.split(',') : []; }
    }
    if (!Array.isArray(perms)) perms = [];
    var clean = [];
    for (var i = 0; i < perms.length && clean.length < 24; i++) {
      var one = String(perms[i] || '').trim();
      if (one && clean.indexOf(one) < 0) clean.push(one);
    }
    return {
      id: String(r.id),
      name: String(r.name || r.id),
      slug: String(r.slug || ''),
      version: String(r.version || '1.0.0'),
      author: String(r.author || '匿名'),
      author_id: String(r.author_id || ''),
      summary: String(r.summary || ''),
      description: String(r.description || ''),
      category: String(r.category || '其他'),
      tags: String(r.tags || ''),
      icon: String(r.icon || 'cube'),
      permissions: clean,
      status: String(r.status || 'approved'),
      review_note: String(r.review_note || ''),
      installs: Number(r.installs) || 0,
      rating: Number(r.rating) || 0,
      created_at: String(r.created_at || ''),
      updated_at: String(r.updated_at || ''),
      reviewed_at: String(r.reviewed_at || '')
    };
  }

  /* meta 里绝不放 code：本地只缓存元信息，代码每次现拉 */
  function stripCode(meta) {
    if (!meta) return meta;
    var out = {};
    for (var k in meta) {
      if (Object.prototype.hasOwnProperty.call(meta, k) && k !== 'code') out[k] = meta[k];
    }
    return out;
  }

  /* 列表不带 code：一是 200 个插件的源码会把响应撑过主进程 1MB 上限，
     二是「代码不落盘、用到才拉」——只有 get() 才取 code。 */
  var LIST_COLS = 'id,name,slug,version,author,author_id,summary,description,category,tags,icon,' +
    'permissions,status,review_note,installs,rating,created_at,updated_at,reviewed_at';

  function listQuery(opt) {
    opt = opt || {};
    var status = opt.status === undefined || opt.status === null || opt.status === '' ? 'approved' : String(opt.status);
    var limit = Math.max(1, Math.min(Number(opt.limit) || 200, 200));
    var parts = ['select=' + LIST_COLS];
    if (status !== 'all' && status !== '*') parts.push('status=eq.' + enc(status));
    if (opt.category) parts.push('category=eq.' + enc(opt.category));
    var kw = String(opt.q || '').trim().slice(0, 60);
    if (kw) {
      parts.push('or=' + encodeURIComponent('(name.ilike.*' + kw + '*,summary.ilike.*' + kw + '*)'));
    }
    parts.push('order=installs.desc');
    parts.push('limit=' + limit);
    return '?' + parts.join('&');
  }

  /* 内置示例是否该出现在这次市场查询结果里（尊重搜索词与分类筛选） */
  function builtinForMarket(opt) {
    opt = opt || {};
    var status = opt.status === undefined || opt.status === null || opt.status === '' ? 'approved' : String(opt.status);
    if (status !== 'approved' && status !== 'all' && status !== '*') return null;
    if (opt.category && String(opt.category) !== BUILTIN_META.category) return null;
    var kw = String(opt.q || '').trim().toLowerCase();
    if (kw) {
      var hay = (BUILTIN_META.name + ' ' + BUILTIN_META.summary + ' ' + BUILTIN_META.author + ' ' + BUILTIN_META.tags).toLowerCase();
      if (hay.indexOf(kw) < 0) return null;
    }
    return Object.assign({}, BUILTIN_META, { permissions: BUILTIN_META.permissions.slice() });
  }

  var market = {
    list: function (opt) {
      return cloud('GET', listQuery(opt)).then(function (r) {
        var rows = Array.isArray(r.body) ? r.body : [];
        var out = [];
        for (var i = 0; i < rows.length; i++) {
          var m = normalizeMeta(rows[i]);
          if (m) out.push(m);
        }
        /* 云端第一批插件还没上架时，市场页是空的。把内置示例放在最前面，
           让第一次打开的人至少能看到「插件长什么样」，而不是一片空白。 */
        var demo = builtinForMarket(opt);
        if (demo && !out.some(function (x) { return x.id === demo.id; })) out.unshift(demo);
        return out;
      });
    },

    get: function (id) {
      id = String(id || '');
      if (!id) return Promise.resolve(null);
      return cloud('GET', '?select=*&id=eq.' + enc(id) + '&limit=1').then(function (r) {
        var rows = Array.isArray(r.body) ? r.body : [];
        if (!rows.length) return null;
        var m = normalizeMeta(rows[0]);
        if (m) m.code = String(rows[0].code || '');
        return m;
      });
    },

    upload: function (payload) {
      var p = payload || {};
      var id = String(p.id || '').trim();
      var name = String(p.name || '').trim();
      var version = String(p.version || '').trim();
      var summary = String(p.summary || '').trim();
      var code = String(p.code || '');

      if (!/^[a-z0-9]+(\.[a-z0-9-]+)+$/.test(id)) {
        return Promise.resolve({ ok: false, error: '插件 ID 要像 com.you.hello 这样' });
      }
      if (!name) return Promise.resolve({ ok: false, error: '缺少插件名称' });
      if (!version) return Promise.resolve({ ok: false, error: '缺少版本号' });
      if (!summary) return Promise.resolve({ ok: false, error: '缺少一句话简介' });
      if (!code.trim()) return Promise.resolve({ ok: false, error: '插件代码不能为空' });
      if (code.length > 204800) return Promise.resolve({ ok: false, error: '代码超过 200KB 上限' });

      var perms = p.permissions;
      if (typeof perms === 'string') {
        try { perms = JSON.parse(perms); } catch (e) { perms = perms.split(','); }
      }
      if (!Array.isArray(perms)) perms = [];
      var uniq = [];
      for (var i = 0; i < perms.length && uniq.length < 24; i++) {
        var one = String(perms[i] || '').trim();
        if (one && uniq.indexOf(one) < 0) uniq.push(one);
      }

      var me = whoami();
      var base = {
        name: name.slice(0, 24),
        version: version.slice(0, 32),
        author: String(p.author || '匿名').slice(0, 24),
        author_id: me,
        summary: summary.slice(0, 60),
        description: String(p.description || ''),
        category: String(p.category || '其他'),
        tags: String(p.tags || ''),
        icon: String(p.icon || 'cube'),
        permissions: JSON.stringify(uniq),
        code: code
      };

      /* 只传 RPC 约定的字段：多塞 slug / updated_at 反而可能让函数里的
         取值逻辑对不上。status 由调用方决定（作者重新提交固定 pending）。 */
      var status = String(p.status || 'pending');
      if (status !== 'pending' && status !== 'approved' && status !== 'rejected') status = 'pending';

      var payload = {
        id: id,
        name: base.name,
        version: base.version,
        author: base.author,
        author_id: base.author_id,
        summary: base.summary,
        description: base.description,
        category: base.category,
        tags: base.tags,
        icon: base.icon,
        code: base.code,
        permissions: base.permissions,
        status: status
      };

      return rpcSend('xcl_plugin_upsert', { p: payload }).then(function (row) {
        if (row && row.error === 'forbidden') {
          return { ok: false, error: '这个插件 ID 已被别人占用，换一个 ID 再提交' };
        }
        var one = Array.isArray(row) ? row[0] : row;
        return { ok: true, id: (one && one.id) || id };
      }).catch(function (e) {
        /* 契约要求 upload 永远 resolve；403 的文案在 rpcSend 里已经翻成中文 */
        return { ok: false, error: msg(e) };
      });
    },

    mine: function (authorId) {
      var me = String(authorId || whoami());
      return cloud('GET', '?select=*&author_id=eq.' + enc(me) + '&order=created_at.desc&limit=200').then(function (r) {
        var rows = Array.isArray(r.body) ? r.body : [];
        var out = [];
        for (var i = 0; i < rows.length; i++) {
          var m = normalizeMeta(rows[i]);
          if (m) {
            m.code = String(rows[i].code || '');
            out.push(m);
          }
        }
        return out;
      });
    },

    remove: function (id) {
      id = String(id || '');
      var me = whoami();
      if (!id) return Promise.resolve({ ok: false, error: '缺少插件 id' });
      /* 先确认归属再删：RPC 是 security definer，不让它替人删别人的东西 */
      return cloud('GET', '?select=author_id&id=eq.' + enc(id)).then(function (r) {
        var rows = Array.isArray(r.body) ? r.body : (r.body ? [r.body] : []);
        if (!rows.length) return { ok: false, error: '没有找到这个插件' };
        if (String(rows[0].author_id || '') !== me) {
          return { ok: false, error: '只能删除本机提交的插件' };
        }
        return rpcSend('xcl_plugin_delete', { p_id: id }).then(function () { return { ok: true }; });
      });
    }
  };

  /* ---------------- 运行状态 ---------------- */
  var plugins = Object.create(null);   /* id -> P */
  var order = [];                      /* 展示顺序，和 mc.plugins.state 一致 */
  var commandRegistry = Object.create(null); /* 唯一 key -> command */
  /* 用户点「启用」但插件记录还没建出来（在等 market.get）时，
     用它记住这段时间里用户是不是又点了「停用」 */
  var wantEnabled = Object.create(null);

  var launch = { running: false, started: false, versionId: '', java: '' };
  var accountCache = null;
  var accountSig = '';
  var installedCache = [];
  var installedAt = 0;
  var lastInstance = '';

  function makePlugin(record) {
    var meta = record.meta || {};
    var P = {
      id: String(record.id),
      meta: meta,
      enabled: !!record.enabled,
      status: 'idle',
      error: '',
      offline: false,
      builtin: !!meta.builtin,
      logs: [],
      loaded: false,
      xcl: null,
      commands: {},
      panel: null,
      onLoad: [],
      onUnload: [],
      timers: [],
      eventOffs: [],
      /* 每次加载 / 卸载都递增：网络回来时如果代数变了，说明用户已经停用，
         这次结果直接丢弃，避免「点了停用又被慢请求复活」 */
      gen: 0
    };
    return P;
  }

  function addLog(P, text) {
    if (!P) return;
    var line = '[' + stamp() + '] ' + clip(text, 2000);
    P.logs.push(line);
    if (P.logs.length > MAX_LOGS) P.logs.splice(0, P.logs.length - MAX_LOGS);
  }

  function logArgs(P, args) {
    var parts = [];
    for (var i = 0; i < args.length; i++) {
      var v = args[i];
      if (typeof v === 'string') parts.push(v);
      else if (v === null || v === undefined) parts.push(String(v));
      else if (v && typeof v.message === 'string' && typeof v.stack === 'string') parts.push(v.message);
      else {
        try { parts.push(JSON.stringify(v)); } catch (e) { parts.push(String(v)); }
      }
    }
    addLog(P, parts.join(' '));
  }

  /* ---------------- 权限 ---------------- */
  function permsOf(P) { return (P && P.meta && P.meta.permissions) || []; }

  function hasPerm(P, name) {
    return permsOf(P).indexOf(name) >= 0;
  }

  function requirePerm(P, name) {
    if (hasPerm(P, name)) return true;
    addLog(P, '[权限不足] 需要 ' + name + ' 权限');
    throw new Error('[权限不足] 需要 ' + name + ' 权限');
  }

  function netHosts(P) {
    var out = [];
    var perms = permsOf(P);
    for (var i = 0; i < perms.length; i++) {
      var one = String(perms[i] || '');
      if (one.indexOf('net:') === 0 && one.length > 4) out.push(one.slice(4).toLowerCase());
    }
    return out;
  }

  function hostCovered(host, list) {
    host = String(host || '').toLowerCase();
    for (var i = 0; i < list.length; i++) {
      var d = String(list[i] || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      if (!d) continue;
      if (d === '*') return true;
      if (d.indexOf('*.') === 0) {
        var base = d.slice(2);
        if (base && host !== base && host.slice(-(base.length + 1)) === '.' + base) return true;
        continue;
      }
      if (host === d || host.slice(-(d.length + 1)) === '.' + d) return true;
    }
    return false;
  }

  /* ---------------- 实例 / 账号 / 主题快照 ---------------- */
  function currentInstance() {
    var v = String(lsGet('mc.lastVer', '') || '').trim();
    if (v) return v;
    var el = doc.getElementById('heroName');
    var t = el ? String(el.textContent || '').trim() : '';
    if (!t || t.indexOf('尚未') === 0 || t.indexOf('选择') >= 0) return '';
    return t;
  }

  function baseVersion(id) {
    var m = String(id || '').match(/^\d+(?:\.\d+)+/);
    return m ? m[0] : String(id || '');
  }

  function loaderOf(id) {
    var s = String(id || '');
    if (/neoforge/i.test(s)) return 'neoforge';
    if (/forge/i.test(s)) return 'forge';
    if (/fabric/i.test(s)) return 'fabric';
    if (/quilt/i.test(s)) return 'quilt';
    if (/optifine/i.test(s)) return 'optifine';
    if (/liteloader/i.test(s)) return 'liteloader';
    return 'vanilla';
  }

  function gameInfo() {
    var inst = currentInstance();
    return {
      instance: inst,
      version: baseVersion(inst),
      loader: loaderOf(inst),
      java: launch.java || '',
      running: !!launch.running,
      status: launch.running ? 'running' : (launch.started ? 'starting' : 'idle')
    };
  }

  function refreshAccount() {
    if (!bridgeOK()) return Promise.resolve(accountCache);
    return invoke('account:active', {}).then(function (r) {
      var d = r && r.ok ? r.data : null;
      var acc = d && d.account ? d.account : null;
      var id = d && d.identity ? d.identity : null;
      if (!acc || !id) {
        var was = accountSig;
        accountCache = null;
        accountSig = '';
        if (was) emit('account:change', { account: null });
        return null;
      }
      var next = {
        name: String(id.username || acc.username || ''),
        uuid: String(id.uuid || acc.uuid || ''),
        type: String(acc.type || 'offline'),
        id: String(acc.id || '')
      };
      var sig = next.name + '|' + next.uuid + '|' + next.type;
      accountCache = next;
      if (sig !== accountSig) {
        accountSig = sig;
        emit('account:change', { account: next });
      }
      return next;
    }).catch(function () { return accountCache; });
  }

  function refreshInstalled() {
    if (!bridgeOK()) return Promise.resolve(installedCache);
    var dir = String(lsGet('mc.gameDir', '') || '').trim();
    return invoke('game:installed', { gameDir: dir }).then(function (r) {
      var list = r && r.ok && r.data ? r.data.versions : [];
      list = Array.isArray(list) ? list : [];
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var one = list[i] || {};
        var id = String(one.id || one);
        if (!id) continue;
        out.push({
          id: id,
          name: id,
          version: baseVersion(id),
          loader: loaderOf(id),
          lastPlayed: Number(one.lastPlayed) || 0
        });
      }
      installedCache = out;
      installedAt = Date.now();
      return out;
    }).catch(function () { return installedCache; });
  }

  function themeInfo() {
    /* 自定义配色时 data-theme 仍是明暗基底（white / dark），
       所以 dark 要先按基底判断，再把 theme 换成 'custom' */
    var base = root.getAttribute('data-theme') || 'sky';
    var custom = root.getAttribute('data-custom') === 'on';
    var cs = window.getComputedStyle ? window.getComputedStyle(root) : null;
    var accent = cs ? String(cs.getPropertyValue('--accent') || '').trim() : '';
    var radiusRaw = cs ? String(cs.getPropertyValue('--r-m') || '').trim() : '';
    var radius = parseFloat(radiusRaw);
    return {
      theme: custom ? 'custom' : base,
      accent: accent || '#0f9fcd',
      radius: isFinite(radius) ? radius : 18,
      dark: base === 'dark'
    };
  }

  /* ---------------- 插件的 xcl 对象 ---------------- */
  /* 定时器包装：插件顶层与回调里用的 setTimeout / setInterval 都被记下来，
     卸载时统一清。用 var 声明在同一个函数作用域里，天然覆盖全局同名函数，
     不污染 window，也不会在插件卸载后继续跑。 */
  var TIMER_PREAMBLE = [
    '/* 沙箱：只给 xcl / document / console。下面这些全局一律遮掉，',
    '   插件想联网必须走 xcl.net.fetch，想存数据必须走 xcl.storage。 */',
    'var __xclRoot = this;',
    'var window = undefined, globalThis = undefined, self = undefined;',
    'var top = undefined, parent = undefined, frames = undefined, opener = undefined;',
    'var require = undefined, module = undefined, exports = undefined, process = undefined, Buffer = undefined;',
    'var fetch = undefined, XMLHttpRequest = undefined, WebSocket = undefined, EventSource = undefined;',
    'var Worker = undefined, importScripts = undefined;',
    'var localStorage = undefined, sessionStorage = undefined, indexedDB = undefined, caches = undefined;',
    'var FMBridge = undefined, XCLPluginHost = undefined;',
    'var __xclRawST = __xclRoot.setTimeout, __xclRawCT = __xclRoot.clearTimeout;',
    'var __xclRawSI = __xclRoot.setInterval, __xclRawCI = __xclRoot.clearInterval;',
    'var __xclTimers = xcl.__timers;',
    'var setTimeout = function (fn, ms) {',
    '  var args = Array.prototype.slice.call(arguments, 2);',
    '  var h = __xclRawST(function () {',
    '    try { fn.apply(null, args); } catch (e) { xcl.log("[定时器异常] " + (e && e.message ? e.message : e)); }',
    '  }, ms);',
    '  __xclTimers.push({ k: "t", h: h });',
    '  return h;',
    '};',
    'var setInterval = function (fn, ms) {',
    '  var args = Array.prototype.slice.call(arguments, 2);',
    '  var h = __xclRawSI(function () {',
    '    try { fn.apply(null, args); } catch (e) { xcl.log("[定时器异常] " + (e && e.message ? e.message : e)); }',
    '  }, ms);',
    '  __xclTimers.push({ k: "i", h: h });',
    '  return h;',
    '};',
    'var clearTimeout = function (h) { __xclRawCT(h); };',
    'var clearInterval = function (h) { __xclRawCI(h); };',
    ''
  ].join('\n');

  function makeConsole(P) {
    function at(kind) {
      return function () {
        var args = ['[' + kind + ']'];
        for (var i = 0; i < arguments.length; i++) args.push(arguments[i]);
        logArgs(P, args);
      };
    }
    return { log: at('log'), info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug') };
  }

  function makeXcl(P) {
    var x = {};

    x.version = API_VERSION;
    x.plugin = {
      id: P.id,
      name: P.meta.name || P.id,
      version: P.meta.version || '1.0.0'
    };
    x.log = function () { logArgs(P, arguments); };

    /* ---- 命令 ---- */
    x.commands = {
      register: function (obj) {
        requirePerm(P, 'ui.command');
        if (!obj || typeof obj !== 'object') throw new Error('commands.register 需要一个对象');
        var cid = String(obj.id || '').trim();
        if (!cid) throw new Error('命令缺少 id');
        if (typeof obj.run !== 'function') throw new Error('命令缺少 run 函数');
        var key = P.id + ':' + cid;
        commandRegistry[key] = {
          key: key,
          id: key,
          cid: cid,
          pluginId: P.id,
          title: String(obj.title || cid),
          desc: String(obj.desc || ''),
          keys: String(obj.keys || ''),
          run: obj.run,
          P: P
        };
        P.commands[cid] = key;
        return key;
      },
      unregister: function (cid) {
        var key = P.commands[String(cid || '')];
        if (!key) return;
        delete commandRegistry[key];
        delete P.commands[String(cid)];
      }
    };

    /* ---- 面板 ---- */
    x.panels = {
      register: function (obj) {
        requirePerm(P, 'ui.panel');
        if (!obj || typeof obj !== 'object') throw new Error('panels.register 需要一个对象');
        if (P.panel) throw new Error('一个插件只能注册一块面板');
        if (typeof obj.mount !== 'function') throw new Error('面板缺少 mount 函数');
        P.panel = {
          id: String(obj.id || 'main'),
          title: String(obj.title || P.meta.name || ''),
          icon: String(obj.icon || 'cube'),
          mount: obj.mount,
          unmount: typeof obj.unmount === 'function' ? obj.unmount : null,
          pluginId: P.id,
          mounted: false,
          el: null
        };
      },
      unregister: function () {
        unmountPanel(P);
        P.panel = null;
      }
    };

    /* ---- 提示 / 对话框 ---- */
    x.ui = {
      toast: function (text, kind) {
        requirePerm(P, 'notify');
        uiToast(text, kind);
      },
      notify: function (text, kind) {
        requirePerm(P, 'notify');
        uiToast(text, kind);
      },
      confirm: function (opt) {
        opt = opt || {};
        return uiDialog({
          title: opt.title || '请确认',
          text: opt.text || '',
          ok: opt.ok || '确定',
          cancel: opt.cancel || '取消',
          danger: !!opt.danger
        });
      },
      prompt: function (opt) {
        opt = opt || {};
        return uiDialog({
          title: opt.title || '请输入',
          text: opt.text || '',
          ok: opt.ok || '确定',
          cancel: opt.cancel || '取消',
          input: true,
          value: opt.value || '',
          placeholder: opt.placeholder || ''
        });
      }
    };

    /* ---- 存储 ---- */
    function skey(k) { return STORE_PREFIX + P.id + '.' + String(k); }
    x.storage = {
      get: function (k, d) {
        requirePerm(P, 'storage');
        var raw = lsGet(skey(k), null);
        if (raw === null) return d === undefined ? null : d;
        try { return JSON.parse(raw); } catch (e) { return d === undefined ? null : d; }
      },
      set: function (k, v) {
        requirePerm(P, 'storage');
        var ok = lsSet(skey(k), JSON.stringify(v === undefined ? null : v));
        if (!ok) throw new Error('本地存储写入失败（可能空间不足）');
        return true;
      },
      remove: function (k) {
        requirePerm(P, 'storage');
        lsRemove(skey(k));
      },
      keys: function () {
        requirePerm(P, 'storage');
        var out = [];
        var pre = STORE_PREFIX + P.id + '.';
        try {
          for (var i = 0; i < localStorage.length; i++) {
            var key = localStorage.key(i);
            if (key && key.indexOf(pre) === 0) out.push(key.slice(pre.length));
          }
        } catch (e) { /* 忽略 */ }
        return out;
      }
    };

    /* ---- 游戏 / 实例 / 账号 ---- */
    x.game = {
      info: function () {
        requirePerm(P, 'game.read');
        return gameInfo();
      },
      launch: function () {
        requirePerm(P, 'game.launch');
        var inst = currentInstance();
        if (!inst) return Promise.resolve({ ok: false, error: '还没有选择实例' });
        if (launch.running) return Promise.resolve({ ok: false, error: '游戏已经在运行中' });

        var memGB = Number(lsGet('mc.mem', '8')) || 8;
        var jvmArgs = String(lsGet('mc.jvmArgs', '') || '').trim().split(/\s+/);
        var cleanArgs = [];
        for (var i = 0; i < jvmArgs.length; i++) if (jvmArgs[i]) cleanArgs.push(jvmArgs[i]);
        var full = $('#swFullscreen');
        var limits = null;
        try { limits = JSON.parse(lsGet('mc.limits', 'null') || 'null') || undefined; } catch (e) { limits = undefined; }

        return invoke('game:launch', {
          versionId: inst,
          gameDir: String(lsGet('mc.gameDir', '') || '').trim(),
          maxMemoryMB: Math.round(memGB * 1024),
          width: Number(lsGet('mc.resW', '')) || 1280,
          height: Number(lsGet('mc.resH', '')) || 720,
          fullscreen: !!(full && full.classList.contains('on')),
          extraJvmArgs: cleanArgs,
          language: lsGet('mc.lang', 'zh_cn'),
          limits: limits,
          superX: lsGet('mc.superX', 'off'),
          gpuPref: lsGet('mc.gpuPref', 'auto')
        }).then(function (r) {
          if (r && r.ok) return { ok: true };
          return { ok: false, error: (r && r.error) || '启动失败' };
        }, function (e) {
          return { ok: false, error: msg(e) };
        });
      }
    };

    x.instances = {
      list: function () {
        requirePerm(P, 'game.read');
        if (!installedCache.length) refreshInstalled();
        return installedCache.slice();
      },
      active: function () {
        requirePerm(P, 'game.read');
        return currentInstance();
      }
    };

    x.account = {
      current: function () {
        requirePerm(P, 'game.read');
        return accountCache ? Object.assign({}, accountCache) : null;
      }
    };

    /* ---- 网络 ---- */
    x.net = {
      fetch: function (url, opts) {
        opts = opts || {};
        var declared = netHosts(P);
        var u;
        try { u = new URL(String(url || '')); } catch (e) { return Promise.reject(new Error('链接格式不正确')); }
        if (u.protocol !== 'https:') return Promise.reject(new Error('插件网络请求只允许 https'));

        var host = u.hostname.toLowerCase();
        if (!hostCovered(host, declared)) {
          addLog(P, '[权限不足] 需要 net:' + host + ' 权限');
          return Promise.reject(new Error('[权限不足] 需要 net:' + host + ' 权限'));
        }

        var method = String(opts.method || 'GET').toUpperCase();
        var timeout = Math.max(1000, Math.min(Number(opts.timeout) || 10000, 15000));
        var body = opts.body;
        if (body !== undefined && body !== null && typeof body !== 'string') {
          body = JSON.stringify(body);
        }

        var headers = {};
        if (opts.headers && typeof opts.headers === 'object') {
          for (var k in opts.headers) {
            if (Object.prototype.hasOwnProperty.call(opts.headers, k)) headers[k] = opts.headers[k];
          }
        }

        return invoke('plugins:fetch', {
          url: String(url),
          method: method,
          headers: headers,
          body: body === undefined || body === null ? '' : body,
          timeout: timeout,
          allowHosts: declared
        }).then(function (r) {
          var d = r && r.data ? r.data : r;
          if (!r || r.ok === false) throw new Error((r && r.error) || '网络请求失败');
          var text = String((d && d.text) || '');
          var json = null;
          if (text) {
            try { json = JSON.parse(text); } catch (e) { json = null; }
          }
          return {
            status: Number(d && d.status) || 0,
            headers: (d && d.headers) || {},
            text: text,
            json: json
          };
        });
      }
    };

    /* ---- 主题 ---- */
    x.theme = { get: function () { return themeInfo(); } };

    /* ---- 事件 ---- */
    x.events = {
      on: function (name, cb) {
        requirePerm(P, 'events');
        name = String(name || '');
        if (EVENTS.indexOf(name) < 0) throw new Error('未知事件：' + name);
        if (typeof cb !== 'function') throw new Error('events.on 需要回调函数');

        var wrap = function (data) {
          try { cb(data); } catch (e) { addLog(P, '[事件回调异常] ' + name + '：' + msg(e)); }
        };
        onBus(name, wrap);

        var rec = { name: name, cb: cb, wrap: wrap };
        P.eventOffs.push(rec);
        return function () {
          offBus(name, wrap);
          var i = P.eventOffs.indexOf(rec);
          if (i >= 0) P.eventOffs.splice(i, 1);
        };
      },
      off: function (name, cb) {
        var i;
        for (i = P.eventOffs.length - 1; i >= 0; i--) {
          var rec = P.eventOffs[i];
          if (rec.name === name && (!cb || rec.cb === cb)) {
            offBus(rec.name, rec.wrap);
            P.eventOffs.splice(i, 1);
          }
        }
      }
    };

    /* ---- 生命周期 ---- */
    x.lifecycle = {
      onLoad: function (fn) {
        if (typeof fn === 'function') P.onLoad.push(fn);
      },
      onUnload: function (fn) {
        if (typeof fn === 'function') P.onUnload.push(fn);
      }
    };

    /* 内部：定时器句柄表，卸载时按它清 */
    x.__timers = P.timers;
    return x;
  }

  /* ---------------- 装载 / 卸载 ---------------- */
  function runGuarded(P, label, fn, args) {
    try {
      var r = fn.apply(null, args || []);
      if (r && typeof r.then === 'function') {
        r.catch(function (e) { addLog(P, '[' + label + '] ' + msg(e)); });
      }
      return r;
    } catch (e) {
      addLog(P, '[' + label + '] ' + msg(e));
      return null;
    }
  }

  function bootPlugin(P, code) {
    P.commands = {};
    P.panel = null;
    P.onLoad = [];
    P.onUnload = [];
    P.timers = [];
    P.eventOffs = [];
    P.xcl = makeXcl(P);

    var fn;
    try {
      fn = new Function('xcl', 'document', 'console', TIMER_PREAMBLE + code);
    } catch (e) {
      throw new Error('代码编译失败：' + msg(e));
    }

    try {
      fn(P.xcl, doc, makeConsole(P));
    } catch (e) {
      throw new Error('运行报错：' + msg(e));
    }

    for (var i = 0; i < P.onLoad.length; i++) {
      runGuarded(P, 'onLoad', P.onLoad[i], []);
    }

    P.loaded = true;
    P.status = 'ready';
    P.error = '';
    P.offline = false;
    addLog(P, '[已加载] v' + (P.meta.version || '1.0.0'));
  }

  function unmountPanel(P) {
    if (!P.panel || !P.panel.mounted) return;
    var panel = P.panel;
    panel.mounted = false;
    if (panel.unmount) runGuarded(P, 'unmount', panel.unmount, [panel.el]);
    panel.el = null;
  }

  /* 只回收运行时注册物，不触发插件自己的 onUnload。
     加载到一半抛错时也走这里，避免留下半个命令 / 定时器。 */
  function clearRuntime(P) {
    unmountPanel(P);

    /* 定时器：先停再清表，避免回调在清理过程中又塞进新句柄 */
    var timers = P.timers || [];
    P.timers = [];
    for (var t = 0; t < timers.length; t++) {
      try {
        if (timers[t].k === 'i') clearInterval(timers[t].h);
        else clearTimeout(timers[t].h);
      } catch (e) { /* 已结束 */ }
    }

    var offs = P.eventOffs || [];
    P.eventOffs = [];
    for (var e = 0; e < offs.length; e++) {
      try { offBus(offs[e].name, offs[e].wrap); } catch (err) { /* 忽略 */ }
    }

    for (var key in P.commands) {
      if (Object.prototype.hasOwnProperty.call(P.commands, key)) delete commandRegistry[P.commands[key]];
    }

    P.commands = {};
    P.panel = null;
    P.onLoad = [];
    P.onUnload = [];
    P.xcl = null;
    P.loaded = false;
  }

  function unloadPlugin(P) {
    if (!P) return;
    P.gen = (P.gen || 0) + 1; /* 作废正在路上的加载结果 */
    var wasLoaded = P.loaded;
    for (var i = 0; i < P.onUnload.length; i++) {
      runGuarded(P, 'onUnload', P.onUnload[i], []);
    }
    clearRuntime(P);
    P.status = 'idle';
    P.offline = false;
    if (wasLoaded) addLog(P, '[已卸载]');
  }

  /* ---------------- 代码来源 ---------------- */
  var BUILTIN_META = {
    id: 'com.xcl.welcome',
    name: '欢迎',
    version: '1.0.0',
    author: 'X Craft Launcher',
    author_id: 'xcl',
    summary: '内置示例：一块欢迎面板 + 一条命令，演示插件 API',
    description: '这个插件不联网、不落盘，代码内置在启动器里，用来给第一次打开插件页的人一个可看的例子。',
    category: '其他',
    tags: '内置,示例',
    icon: 'spark',
    permissions: ['ui.panel', 'ui.command', 'game.read', 'notify'],
    status: 'approved',
    installs: 0,
    builtin: true
  };

  function builtinCode() {
    return [
      '/* 内置示例插件：展示版本、当前实例，并提供一条打开文档的命令。 */',
      'xcl.panels.register({',
      '  id: "welcome",',
      '  title: "欢迎使用插件",',
      '  icon: "spark",',
      '  mount: function (el) {',
      '    var info = xcl.game.info();',
      '    var verEl = document.getElementById("aboutVer");',
      '    var appVer = verEl ? String(verEl.textContent || "").replace(/^v/i, "") : "1.1.8";',
      '    var inst = info.instance || "还没有选择实例";',
      '    el.innerHTML =',
      '      "<div style=\\"padding:18px 20px;border-radius:var(--r-m);background:var(--panel);border:1px solid var(--stroke)\\">" +',
      '        "<div style=\\"font-size:15px;font-weight:650;color:var(--txt)\\">欢迎回来</div>" +',
      '        "<p style=\\"margin:8px 0 0;font-size:12.5px;line-height:1.7;color:var(--txt-2)\\">" +',
      '          "插件在沙箱里运行，只能使用规范里声明过的能力。这个面板本身就是一块插件面板。" +',
      '        "</p>" +',
      '        "<div style=\\"display:grid;gap:8px;margin-top:14px\\">" +',
      '          row("启动器版本", "v" + appVer) +',
      '          row("当前实例", esc(inst)) +',
      '          row("加载器", (info.loader || "vanilla").toUpperCase()) +',
      '        "</div>" +',
      '      "</div>";',
      '',
      '    function row(k, v) {',
      '      return "<div style=\\"display:flex;justify-content:space-between;gap:12px;padding:9px 12px;" +',
      '        "border-radius:var(--r-s);background:var(--panel-2)\\">" +',
      '        "<span style=\\"font-size:12px;color:var(--txt-3)\\">" + esc(k) + "</span>" +',
      '        "<span style=\\"font-size:12.5px;color:var(--txt)\\">" + esc(v) + "</span></div>";',
      '    }',
      '    function esc(s) {',
      '      return String(s == null ? "" : s).replace(/[&<>\\"\\\']/g, function (c) {',
      '        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\\"": "&quot;", "\'": "&#39;" }[c];',
      '      });',
      '    }',
      '  }',
      '});',
      '',
      'xcl.commands.register({',
      '  id: "docs",',
      '  title: "打开插件文档",',
      '  desc: "查看插件开发规范与示例",',
      '  run: function () {',
      '    var nav = document.querySelector(".rail-btn[data-page=plugins]");',
      '    if (nav) nav.click();',
      '    setTimeout(function () {',
      '      var dev = document.getElementById("plgDevBtn");',
      '      if (!dev) { xcl.ui.toast("插件页还没准备好，稍后再试"); return; }',
      '      dev.click();',
      '      setTimeout(function () {',
      '        var docBtn = document.querySelector(".plg-mask [data-dev=doc]");',
      '        if (docBtn) docBtn.click();',
      '        else xcl.ui.toast("没有找到文档入口");',
      '      }, 160);',
      '    }, 220);',
      '  }',
      '});',
      ''
    ].join('\n');
  }

  function fetchCode(P) {
    if (P.builtin) return Promise.resolve({ code: builtinCode(), meta: BUILTIN_META });
    return market.get(P.id).then(function (rec) {
      if (!rec) throw new Error('云端找不到这个插件（可能已下架）');
      if (!rec.code) throw new Error('云端没有返回插件代码');
      return { code: rec.code, meta: normalizeMeta(rec) };
    });
  }

  function loadPlugin(P) {
    if (!P) return Promise.resolve({ ok: false, error: '插件不存在' });
    if (P.loaded) return Promise.resolve({ ok: true });
    var gen = (P.gen || 0) + 1;
    P.gen = gen;
    P.status = 'loading';
    P.error = '';
    P.offline = false;

    return fetchCode(P).then(function (res) {
      if (gen !== P.gen) return { ok: false, error: '加载已取消' };
      /* 复制一份：内置插件的 meta 是常量对象，直接挂上去会被后续写入污染 */
      if (res.meta) P.meta = Object.assign({}, res.meta);
      if (res.meta) P.meta.builtin = P.builtin;
      bootPlugin(P, res.code);
      return { ok: true };
    }).catch(function (e) {
      if (gen !== P.gen) return { ok: false, error: '加载已取消' };
      clearRuntime(P);
      P.status = 'error';
      P.error = msg(e);
      P.offline = /云端|网络|连接|超时|DNS|解析/.test(P.error);
      addLog(P, '[加载失败] ' + P.error);
      return { ok: false, error: P.error };
    }).then(function (r) {
      if (gen === P.gen) notifyChange();
      return r;
    });
  }

  /* ---------------- 状态持久化 ---------------- */
  function readState() {
    var arr = jsonGet(STATE_KEY, []);
    if (!Array.isArray(arr)) arr = [];
    var out = [];
    var seen = {};
    for (var i = 0; i < arr.length; i++) {
      var rec = arr[i] || {};
      var id = String(rec.id || '');
      if (!id || seen[id]) continue;
      seen[id] = 1;
      out.push({
        id: id,
        meta: rec.meta || {},
        enabled: rec.enabled !== false,
        version: String(rec.version || (rec.meta && rec.meta.version) || '1.0.0')
      });
    }
    return out;
  }

  function saveState() {
    var arr = [];
    for (var i = 0; i < order.length; i++) {
      var P = plugins[order[i]];
      if (!P) continue;
      arr.push({
        id: P.id,
        meta: stripCode(P.meta),
        enabled: !!P.enabled,
        version: (P.meta && P.meta.version) || '1.0.0'
      });
    }
    lsSet(STATE_KEY, JSON.stringify(arr));
  }

  function addRecord(meta, enabled) {
    var id = String(meta.id || '');
    if (!id) return null;
    if (plugins[id]) return plugins[id];
    var P = makePlugin({
      id: id,
      meta: stripCode(meta),
      enabled: !!enabled,
      version: meta.version
    });
    P.builtin = id === 'com.xcl.welcome' || !!meta.builtin;
    plugins[id] = P;
    order.push(id);
    return P;
  }

  function seedBuiltin() {
    var id = BUILTIN_META.id;
    if (!plugins[id]) {
      var P = addRecord(BUILTIN_META, true);
      if (P) {
        P.builtin = true;
        P.meta.builtin = true;
      }
      return true;
    }
    /* 旧版本存下来的记录可能缺权限（早期字段没补齐），补一次默认值，
       否则内置插件会以「权限不足」失败，用户看到一条莫名其妙的日志 */
    var cur = plugins[id];
    if (!permsOf(cur).length) {
      cur.meta = Object.assign({}, BUILTIN_META, cur.meta, { id: id, builtin: true });
      if (!Array.isArray(cur.meta.permissions) || !cur.meta.permissions.length) {
        cur.meta.permissions = BUILTIN_META.permissions.slice();
      }
      cur.builtin = true;
    }
    return false;
  }

  /* ---------------- 宿主 API ---------------- */
  function findCommand(id) {
    id = String(id || '');
    if (commandRegistry[id]) return commandRegistry[id];
    /* 允许只传插件内的短 id，但必须唯一，避免误跑别人的命令 */
    var hit = null;
    for (var key in commandRegistry) {
      if (!Object.prototype.hasOwnProperty.call(commandRegistry, key)) continue;
      var c = commandRegistry[key];
      if (c.cid === id) {
        if (hit) return null;
        hit = c;
      }
    }
    return hit;
  }

  /* 启用成功后上报一次安装数。失败不影响插件本身，也不阻塞界面。 */
  function countInstall(P) {
    if (!P || P.builtin) return;
    try {
      rpcSend('xcl_plugin_install', { p_id: P.id })['catch'](function () { });
    } catch (e) { /* 忽略 */ }
  }

  var host = {
    apiVersion: API_VERSION,

    market: market,

    installed: {
      list: function () {
        var out = [];
        for (var i = 0; i < order.length; i++) {
          var P = plugins[order[i]];
          if (!P) continue;
          out.push({
            id: P.id,
            meta: P.meta,
            enabled: !!P.enabled,
            status: P.status,
            error: P.error || '',
            offline: !!P.offline,
            builtin: !!P.builtin
          });
        }
        return out;
      },

      enable: function (id) {
        id = String(id || '');
        wantEnabled[id] = true;
        var P = plugins[id];
        if (P && P.enabled && P.loaded) return Promise.resolve({ ok: true });

        if (!P) {
          /* 从市场直接启用：先拿到记录（含 code），再落一条本地状态 */
          return market.get(id).then(function (rec) {
            if (!wantEnabled[id]) return { ok: false, error: '已取消' };
            if (!rec) throw new Error('云端找不到这个插件');
            var made = addRecord(rec, true);
            return loadPlugin(made).then(function (r) {
              if (!wantEnabled[id]) {
                /* 用户在这段时间里点了停用：别把刚加载好的插件留在内存里 */
                made.enabled = false;
                if (made.loaded) unloadPlugin(made);
                made.status = 'idle';
                saveState();
                notifyChange();
                return { ok: false, error: '已取消' };
              }
              if (!r.ok) {
                /* 加载失败不留启用态，避免下次启动反复重试 */
                made.enabled = false;
                saveState();
                notifyChange();
                return r;
              }
              /* 只在「从市场首次启用」时计数一次；计数失败不影响插件使用 */
              countInstall(made);
              saveState();
              notifyChange();
              return r;
            });
          }).catch(function (e) {
            return { ok: false, error: msg(e) };
          });
        }

        P.enabled = true;
        saveState();
        return loadPlugin(P).then(function (r) {
          if (!r.ok) {
            P.enabled = false;
            saveState();
          } else {
            countInstall(P);
          }
          notifyChange();
          return r;
        });
      },

      disable: function (id) {
        id = String(id || '');
        wantEnabled[id] = false;
        var P = plugins[id];
        if (!P) return;
        unloadPlugin(P);
        P.enabled = false;
        P.status = 'idle';
        saveState();
        notifyChange();
      },

      uninstall: function (id) {
        id = String(id || '');
        wantEnabled[id] = false;
        var P = plugins[id];
        if (!P) return;
        if (P.builtin) return; /* 内置插件只允许停用，不移除 */
        unloadPlugin(P);
        delete plugins[id];
        var i = order.indexOf(id);
        if (i >= 0) order.splice(i, 1);

        /* 按前缀清掉这个插件自己的存储，不碰别家的 key */
        var pre = STORE_PREFIX + id + '.';
        try {
          var doomed = [];
          for (var k = 0; k < localStorage.length; k++) {
            var key = localStorage.key(k);
            if (key && key.indexOf(pre) === 0) doomed.push(key);
          }
          for (var d = 0; d < doomed.length; d++) lsRemove(doomed[d]);
        } catch (e) { /* 忽略 */ }

        saveState();
        notifyChange();
      }
    },

    commands: {
      list: function () {
        var out = [];
        for (var key in commandRegistry) {
          if (!Object.prototype.hasOwnProperty.call(commandRegistry, key)) continue;
          var c = commandRegistry[key];
          out.push({ id: c.id, title: c.title, pluginId: c.pluginId, desc: c.desc, keys: c.keys });
        }
        out.sort(function (a, b) { return a.title.localeCompare(b.title); });
        return out;
      },
      run: function (id) {
        var c = findCommand(id);
        if (!c) return false;
        var P = c.P;
        try {
          var r = c.run.apply(null, []);
          if (r && typeof r.then === 'function') {
            r.catch(function (e) { addLog(P, '[命令异常] ' + c.cid + '：' + msg(e)); });
          }
          return true;
        } catch (e) {
          addLog(P, '[命令异常] ' + c.cid + '：' + msg(e));
          return false;
        }
      }
    },

    /* 面板：规范里插件能注册，但 269 的详情页暂未挂载。
       这里把能力备好，界面接上时直接调用即可。 */
    panels: {
      list: function () {
        var out = [];
        for (var i = 0; i < order.length; i++) {
          var P = plugins[order[i]];
          if (P && P.enabled && P.panel) {
            out.push({
              pluginId: P.id,
              id: P.panel.id,
              title: P.panel.title,
              icon: P.panel.icon,
              mounted: !!P.panel.mounted
            });
          }
        }
        return out;
      },
      mount: function (pluginId, el) {
        var P = plugins[String(pluginId || '')];
        if (!P || !P.panel || !el) return false;
        if (P.panel.mounted) return true;
        P.panel.el = el;
        P.panel.mounted = true;
        var ok = true;
        try {
          P.panel.mount(el, { pluginId: P.id, version: P.meta.version });
        } catch (e) {
          ok = false;
          addLog(P, '[面板异常] ' + msg(e));
        }
        return ok;
      },
      unmount: function (pluginId) {
        var P = plugins[String(pluginId || '')];
        if (P) unmountPanel(P);
      }
    },

    eventBus: {
      on: function (name, cb) {
        if (typeof cb !== 'function') return function () {};
        onBus(String(name || ''), cb);
        return function () { offBus(String(name || ''), cb); };
      },
      off: function (name, cb) {
        offBus(String(name || ''), cb);
      }
    },

    on: function (name, cb) {
      return host.eventBus.on(name, cb);
    },

    off: function (name, cb) {
      host.eventBus.off(name, cb);
    },

    logs: function (id) {
      var P = plugins[String(id || '')];
      return P ? P.logs.slice() : [];
    },

    whoami: whoami,

    refresh: function () {
      var tasks = [];
      for (var i = 0; i < order.length; i++) {
        var P = plugins[order[i]];
        if (!P || !P.enabled) continue;
        (function (one) {
          unloadPlugin(one);
          tasks.push(loadPlugin(one));
        })(P);
      }
      if (!tasks.length) {
        notifyChange();
        return Promise.resolve([]);
      }
      return Promise.all(tasks).then(function (res) {
        notifyChange();
        return res;
      });
    }
  };

  /* ---------------- 真实信号 → 事件 ---------------- */
  var launchExitAt = 0;

  function onLaunchState(d) {
    if (!d || !d.state) return;
    if (d.state === 'prepare' || d.state === 'starting' || d.state === 'running') {
      launch.versionId = String(d.versionId || launch.versionId || '');
      if (d.java) launch.java = String(d.java);
      /* prepare 是每次启动的第一帧：上一轮如果没走到 exit（组装失败直接返回），
         这里把 started 复位，下一次仍能重新发出 launch:start */
      if (d.state === 'prepare' && !launch.running) launch.started = false;
      if (!launch.started) {
        launch.started = true;
        emit('launch:start', {
          instance: launch.versionId || currentInstance(),
          versionId: launch.versionId,
          java: launch.java
        });
      }
      launch.running = d.state === 'running';
      if (launch.running && d.pid) launch.pid = d.pid;
      return;
    }
    if (d.state === 'exit') {
      launch.running = false;
      launch.started = false;
      launch.java = '';
      launchExitAt = Date.now();
      emit('launch:exit', {
        instance: String(d.versionId || launch.versionId || currentInstance()),
        code: d.code === undefined ? null : d.code
      });
    }
  }

  /* gameExit 与 launchState 的 exit 可能重复，2 秒内只认一次 */
  function onGameExit(d) {
    if (Date.now() - launchExitAt < 2000) return;
    launchExitAt = Date.now();
    launch.running = false;
    launch.started = false;
    emit('launch:exit', {
      instance: launch.versionId || currentInstance(),
      code: d && d.code !== undefined ? d.code : null
    });
  }

  function bindBridgeEvents() {
    if (!bridgeOK() || typeof window.FMBridge.on !== 'function') return;
    try {
      window.FMBridge.on('game:launchState', onLaunchState);
      window.FMBridge.on('gameExit', onGameExit);
      window.FMBridge.on('account:loginSuccess', function () { refreshAccount(); });
      window.FMBridge.on('account:loginError', function () { refreshAccount(); });
    } catch (e) { /* 通道缺失不影响插件本身 */ }
  }

  function watchTheme() {
    var last = JSON.stringify(themeInfo());
    var timer = 0;
    function fire() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = 0;
        var info = themeInfo();
        var sig = JSON.stringify(info);
        if (sig === last) return;
        last = sig;
        emit('theme:change', info);
      }, 80);
    }
    if (typeof MutationObserver !== 'function') return;
    var mo = new MutationObserver(fire);
    mo.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-custom', 'style'] });
  }

  function startPollers() {
    /* 实例：没有可靠的切换事件，只能看值变没变。3 秒一次只读 localStorage，开销可忽略。
       启动时先记下当前值做基线，之后「无 → 有」也算一次切换 */
    function checkInstance() {
      var inst = currentInstance();
      if (inst === lastInstance) return;
      lastInstance = inst;
      if (!inst) return;
      emit('instance:change', { instance: inst, version: baseVersion(inst), loader: loaderOf(inst) });
    }
    lastInstance = currentInstance();
    setInterval(checkInstance, 3000);

    /* 账号：登录成功 / 失败有事件，但「切换当前账号」没有，补一个低频轮询 */
    setInterval(function () {
      if (doc.hidden) return;
      refreshAccount();
    }, 8000);

    /* 已安装版本列表：实例切换后 60 秒内要能反映到 xcl.instances.list */
    setInterval(function () {
      if (doc.hidden) return;
      refreshInstalled();
    }, 60000);
  }

  /* ---------------- 启动 ---------------- */
  function loadEnabled() {
    var queue = [];
    for (var i = 0; i < order.length; i++) {
      var P = plugins[order[i]];
      if (P && P.enabled && !P.loaded) queue.push(P);
    }
    /* 串行加载：避免一次开十几个 https 请求，也方便按顺序看日志 */
    var p = Promise.resolve();
    queue.forEach(function (one) {
      p = p.then(function () { return loadPlugin(one); });
    });
    return p;
  }

  function boot() {
    injectCss();

    var state = readState();
    for (var i = 0; i < state.length; i++) {
      var rec = state[i];
      var seedMeta = Object.assign({}, rec.meta || {}, { id: rec.id });
      var P = addRecord(seedMeta, rec.enabled);
      if (!P) continue;
      P.meta = seedMeta;
      P.enabled = rec.enabled;
      P.builtin = rec.id === BUILTIN_META.id || !!P.meta.builtin;
    }
    seedBuiltin();
    saveState();

    watchTheme();
    bindBridgeEvents();
    refreshAccount();
    refreshInstalled();
    startPollers();

    /* 稍等一下再拉代码：让 269 的界面先挂好，加载失败也有地方展示 */
    setTimeout(function () { loadEnabled(); }, 600);

    /* 安装完成后刷新一次版本列表 */
    if (bridgeOK() && typeof window.FMBridge.on === 'function') {
      try {
        window.FMBridge.on('game:installState', function (d) {
          if (d && d.state === 'done') refreshInstalled();
        });
      } catch (e) { /* 忽略 */ }
    }
  }

  window.XCLPluginHost = host;
  /* 命令面板（170-command.js）如果要接插件命令，从这里取；目前它只扫 DOM，
     所以插件命令暂时通过 XCLPluginHost.commands.run(id) 执行。 */
  window.__xclCommandProvider = function () { return host.commands.list(); };

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
