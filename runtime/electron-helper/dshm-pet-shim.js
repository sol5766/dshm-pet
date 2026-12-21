/* global MouseEvent */
(function () {
  var native = globalThis.__DSHM_PET_BRIDGE__;
  // JD-019：插件 sprite/input.js 对 e.screenX 再做一次 toLocal(÷scale)，而 ArkWeb 的
  // screenX 已是 CSS px ⇒ 拖拽位移被二次除 scale。这里把 screenX/Y 还原成物理 px，
  // 插件内部 ÷scale 后正好得到 CSS px，拖拽 1:1。
  // 2026-12-19：ArkWeb 的 MouseEvent.screenX 原生值等于 clientX（窗口相对坐标），
  // window.screenX 又是窗口目标位置/更新滞后，与 clientX 基准不一致，窗口逐帧移动时
  // 算出的屏幕坐标会来回跳（拖动方向抖动）。优先用原生桥同步取 ArkUI onTouch 的
  // displayX/displayY（屏幕坐标系，与窗口位置无关）；其次取子窗实际 windowRect +
  // clientX；最后才回退 window.screenX。
  var originCache = (typeof WeakMap === 'function') ? new WeakMap() : null;
  var pointCache = (typeof WeakMap === 'function') ? new WeakMap() : null;
  function nativeScreenPoint(ev) {
    if (pointCache && ev && typeof ev === 'object') {
      var pc = pointCache.get(ev);
      if (pc !== undefined) return pc;
    }
    var res = null;
    try {
      // 原生侧 onTouch 通过 runJavaScript 推送到页面全局变量（异步、零同步桥开销）
      var pushed = globalThis.__DSHM_PET_POINTER__;
      if (pushed && isFinite(Number(pushed[0])) && isFinite(Number(pushed[1])) && Number(pushed[2]) > 0) {
        var d0 = window.devicePixelRatio || 1;
        res = { x: Number(pushed[0]) * d0, y: Number(pushed[1]) * d0 };
      }
    } catch (e) { }
    if (res === null) {
      try {
        if (native && typeof native.getNativePointer === 'function') {
          var raw = String(native.getNativePointer() || '');
          if (raw) {
            var p = raw.split(',');
            var nx = Number(p[0]), ny = Number(p[1]), nc = Number(p[2]);
            if (isFinite(nx) && isFinite(ny) && nc > 0) {
              var d = window.devicePixelRatio || 1;
              res = { x: nx * d, y: ny * d };
            }
          }
        }
      } catch (e) { }
    }
    if (pointCache && ev && typeof ev === 'object') pointCache.set(ev, res);
    return res;
  }
  function eventWinOrigin(ev) {
    try {
      if (!native || typeof native.getWinOrigin !== 'function') return null;
      if (originCache && ev && typeof ev === 'object') {
        var cached = originCache.get(ev);
        if (cached !== undefined) return cached;
      }
      var raw = String(native.getWinOrigin() || '');
      var res = null;
      if (raw) {
        var parts = raw.split(',');
        var lx = Number(parts[0]), ly = Number(parts[1]);
        if (isFinite(lx) && isFinite(ly)) res = { x: lx, y: ly };
      }
      if (originCache && ev && typeof ev === 'object') originCache.set(ev, res);
      return res;
    } catch (e) { return null; }
  }
  try {
    var dpr = window.devicePixelRatio || 1;
    if (dpr !== 1 && typeof MouseEvent === 'function') {
      var px = Object.getOwnPropertyDescriptor(MouseEvent.prototype, 'screenX');
      var py = Object.getOwnPropertyDescriptor(MouseEvent.prototype, 'screenY');
      if (px && px.get) {
        Object.defineProperty(MouseEvent.prototype, 'screenX', {
          configurable: true,
          get: function () {
            try {
              var ns = nativeScreenPoint(this);
              if (ns) { return ns.x; }
            } catch (e) { }
            try {
              var o = eventWinOrigin(this);
              if (o) { return o.x + this.clientX * dpr; }
            } catch (e) { }
            try {
              if (typeof window !== 'undefined' && typeof window.screenX === 'number') {
                return (window.screenX + this.clientX) * dpr;
              }
            } catch (e) { }
            return px.get.call(this) * dpr;
          },
        });
      }
      if (py && py.get) {
        Object.defineProperty(MouseEvent.prototype, 'screenY', {
          configurable: true,
          get: function () {
            try {
              var ns = nativeScreenPoint(this);
              if (ns) { return ns.y; }
            } catch (e) { }
            try {
              var o = eventWinOrigin(this);
              if (o) return o.y + this.clientY * dpr;
            } catch (e) { }
            try {
              if (typeof window !== 'undefined' && typeof window.screenY === 'number') {
                return (window.screenY + this.clientY) * dpr;
              }
            } catch (e) { }
            return py.get.call(this) * dpr;
          },
        });
      }
    }
  } catch (e) {
    /* 事件原型不可改：保留原语义 */
  }

  // ArkWeb 下 WebM 的「透明」底色实测 alpha=1/255，浅色背景上会显出淡灰矩形（插件
  // PET_ALPHA_FIX_ENABLED 默认关闭）。这里强制挂 pet-alpha-fix 类，启用 index.html
  // 里的 SVG 滤镜把 alpha 扣掉 1/255 精确归零。
  // 插件 PET_ALPHA_FIX_ENABLED 默认关闭：SVG 滤镜每帧按视频尺寸重算会掉帧，
  // 那 1/255 的底色在浅色背景上几乎不可见，这里不再强制开启。

  // JD-018：触摸拖拽被 Chromium 的默认 touch-action 滚动判定吃掉；补一行覆盖。
  function installTouchCss() {
    try {
      if (document.getElementById('dshm-pet-touch-css')) return;
      var s = document.createElement('style');
      s.id = 'dshm-pet-touch-css';
      s.textContent = '.pet-hit{touch-action:none!important}';
      (document.head || document.documentElement).appendChild(s);
    } catch (e) {
      /* 无 DOM：忽略 */
    }
  }
  if (document.head) installTouchCss();
  else document.addEventListener('DOMContentLoaded', installTouchCss);

  var cbs = { displays: [], pointerLeft: [], flight: [], hit: [] };
  var lastDisplays = null;
  globalThis.__DSHM_PET_DELIVER__ = function (name, payload) {
    try {
      if (name === 'displays') {
        lastDisplays = payload;
        for (var i = 0; i < cbs.displays.length; i++) cbs.displays[i](payload);
      } else if (name === 'pointerLeft') {
        for (var j = 0; j < cbs.pointerLeft.length; j++) cbs.pointerLeft[j]();
      } else if (name === 'flight') {
        for (var k = 0; k < cbs.flight.length; k++) cbs.flight[k](payload);
      } else if (name === 'hit') {
        for (var m = 0; m < cbs.hit.length; m++) cbs.hit[m](payload);
      }
    } catch (e) {
      /* 页面回调异常不阻断 */
    }
  };
  // —— 窗口几何：宠物本体 ∪ 可见插件 UI 的并集（物理像素）；#root 平移锚定宠物 ——
  // 常态窗口紧贴宠物（+20px），消除大块透明余量与窗口阴影矩形；菜单/气泡/待办/对话
  // 出现时按 DOM 实测尺寸自动扩窗，消失自动回缩。
  var lastFullArgs = null;
  var applied = null;
  var appliedTransform = '';
  var PAD = 20;
  var UI_SEL = '[class*="dsh-pet-"],[class*="pet-bubble"],[class*="pet-error"]';
  var uiUnion = null;

  /**
   * 节点是否真的看不见：自身或祖先 display:none / visibility:hidden / opacity:0。
   * 只看自身不够——折叠的待办、收起的对话窗内部子节点自身 opacity 仍为 1。
   * 一次 refreshUI 内用 Map 记忆判定结果，避免同一批祖先被重复 getComputedStyle。
   */
  function hiddenVerdicts() {
    var cache = new Map();
    return function isHiddenNode(el) {
      if (typeof getComputedStyle !== 'function') return false;
      var chain = [];
      var node = el;
      while (node && node.nodeType === 1 && chain.length < 8 && !cache.has(node)) {
        chain.push(node);
        node = node.parentElement;
      }
      var hidden = node && cache.has(node) ? cache.get(node) : false;
      for (var i = chain.length - 1; i >= 0; i--) {
        if (!hidden) {
          var cs = getComputedStyle(chain[i]);
          hidden = cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0;
        }
        cache.set(chain[i], hidden);
      }
      return hidden;
    };
  }

  /** 查询可见插件 UI 的屏幕包围盒（菜单打开后宠物停止漫游，缓存到下一次刷新仍有效）。 */
  function refreshUI() {
    var args = lastFullArgs;
    if (!args) return;
    var dpr = window.devicePixelRatio || 1;
    var winX = applied ? applied.x : args[0];
    var winY = applied ? applied.y : args[1];
    var u = null;
    try {
      var isHiddenNode = hiddenVerdicts();
      var els = document.querySelectorAll(UI_SEL);
      for (var i = 0; i < els.length; i++) {
        // 只看真正可见的节点：opacity:0 的隐藏气泡/面板（如 .pet-bubble 收起态、待办折叠区）
        // 仍占布局盒子，若计入会把窗口撑大，拖动时多出一圈本不该存在的透明区与重绘面积。
        if (isHiddenNode(els[i])) continue;
        var rc = els[i].getBoundingClientRect();
        if (rc.width <= 1 || rc.height <= 1) continue;
        var l = winX + rc.left * dpr;
        var t = winY + rc.top * dpr;
        var r = winX + rc.right * dpr;
        var b = winY + rc.bottom * dpr;
        if (!u) {
          u = { l: l, t: t, r: r, b: b };
        } else {
          if (l < u.l) u.l = l;
          if (t < u.t) u.t = t;
          if (r > u.r) u.r = r;
          if (b > u.b) u.b = b;
        }
      }
    } catch (e) {
      /* DOM 未就绪 */
    }
    uiUnion = u;
    recompute();
  }

  function recompute() {
    var args = lastFullArgs;
    var size = args ? args[6] : 0;
    if (!native || !args || !(size > 0)) return;
    var dpr = window.devicePixelRatio || 1;
    var winH = (size * 9) / 16 + args[7];
    var left = args[4];
    var top = args[5];
    var right = args[4] + size;
    var bottom = args[5] + winH;
    if (uiUnion) {
      if (uiUnion.l < left) left = uiUnion.l;
      if (uiUnion.t < top) top = uiUnion.t;
      if (uiUnion.r > right) right = uiUnion.r;
      if (uiUnion.b > bottom) bottom = uiUnion.b;
    }
    left = Math.floor(left - PAD);
    top = Math.floor(top - PAD);
    // 尺寸按 4px 网格向上取整：right-left 的小数部分每帧都在变，直接 round 会让窗口宽高
    // 在 ±1px 间抖动，每帧都触发「清掩码 + resize + 重挂 4px 边框掩码」（每次重建几百 KB
    // 的 alpha 数组），拖动时表现为一顿一顿。量化后尺寸在拖动期间恒定，只在气泡/菜单出现时跳变。
    var tw = Math.ceil((right - left + PAD) / 4) * 4;
    var th = Math.ceil((bottom - top + PAD) / 4) * 4;
    if (
      !applied ||
      Math.abs(applied.x - left) > 1 ||
      Math.abs(applied.y - top) > 1 ||
      applied.w !== tw ||
      applied.h !== th
    ) {
      applied = { x: left, y: top, w: tw, h: th };
      if (typeof native.setBoundsAsync === 'function') {
        native.setBoundsAsync(left, top, tw, th, args[4], args[5], args[6], args[7], args[8], args[9], args[10], args[11]);
      } else {
        native.setBounds(left, top, tw, th, args[4], args[5], args[6], args[7], args[8], args[9], args[10], args[11]);
      }
    }
    var root = document.getElementById('root');
    if (root) {
      var dbg = window.__dshPetDebug || {};
      var wo = dbg.winOffset || { x: args[10] / dpr, y: args[11] / dpr };
      var transform = 'translate(' + ((args[4] - left) / dpr - wo.x) + 'px,'
        + ((args[5] - top) / dpr - wo.y) + 'px)';
      if (transform !== appliedTransform) {
        appliedTransform = transform;
        root.style.transform = transform;
      }
    }
  }

  var refreshQueued = false;
  function queueRefreshUI() {
    if (refreshQueued) return;
    refreshQueued = true;
    var run = function () {
      refreshQueued = false;
      refreshUI();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
  }
  try {
    var mo = new MutationObserver(function () { queueRefreshUI(); });
    // 只观察 class/子节点：自身写 #root style.transform 不应引发回环。
    // 回调按 rAF 合并：拖动时气泡/菜单每帧改 class，若同步全量 querySelectorAll + 布局读取，
    // 会把主线程拖进强制回流。
    mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    setInterval(refreshUI, 250);
  } catch (e) { /* 无 MutationObserver：仅靠 setBounds 驱动 */ }
  window.__dshmNative = true;
  window.petBridge = {
    reload: function () {
      if (typeof window.__dshmPetReload === 'function') {
        window.__dshmPetReload();
      }
    },
    setBounds: function (x, y, w, h, boxX, boxY, size, bottomPad, vx, vy, marginL, marginT) {
      lastFullArgs = [
        Number(x),
        Number(y),
        Number(w),
        Number(h),
        Number(boxX),
        Number(boxY),
        Number(size),
        Number(bottomPad),
        Number(vx),
        Number(vy),
        Number(marginL),
        Number(marginT),
      ];
      recompute();
    },
    setInteractive: function (v) {
      if (native) native.setInteractive(!!v);
    },
    setInputBusy: function (v) {
      if (native) native.setInputBusy(!!v);
    },
    setInputRegions: function (v) {
      if (native) native.setInputRegions(JSON.stringify(v || []));
    },
    requestKeyboardFocus: function () {
      if (native) native.requestKeyboardFocus();
    },
    openDshSite: function (u) {
      if (native) native.openDshSite(String(u));
    },
    focusDshHost: function () {
      if (native) native.focusDshHost();
    },
    captureScreen: function () {
      return Promise.resolve(null);
    },
    onFlightStates: function (cb) {
      cbs.flight.push(cb);
    },
    reportCollide: function () {},
    onPetHit: function (cb) {
      cbs.hit.push(cb);
    },
    onDisplays: function (cb) {
      cbs.displays.push(cb);
      if (lastDisplays) cb(lastDisplays);
    },
    onPointerLeft: function (cb) {
      cbs.pointerLeft.push(cb);
    },
  };
})();
