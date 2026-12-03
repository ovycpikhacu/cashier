(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var KEYS = { settings: "cashier.settings", products: "cashier.products", meta: "cashier.meta", cart: "cashier.cart" };

  function read(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var val = JSON.parse(raw);
      return (fallback && !Array.isArray(fallback)) ? Object.assign({}, fallback, val) : val;
    } catch (e) { return fallback; }
  }

  function write(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch (e) { toast("Could not save on this device. Storage may be full or blocked."); return false; }
  }

  var state = {
    settings: read(KEYS.settings, { owner: "", repo: "shop-data", token: "", shop: "", footer: "Thank you", device: "A" }),
    products: read(KEYS.products, {}),
    meta: read(KEYS.meta, { updated: null }),
    index: new Map()
  };

  // ---------- helpers ----------
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.classList.remove("show"); }, 2600);
  }

  function money(n) { return "Rp" + Number(n).toLocaleString("id-ID"); }

  // Barcodes are matched without leading zeros, so 091846106308 and 0091846106308 are the same item.
  function norm(code) { return String(code).replace(/\D/g, "").replace(/^0+/, ""); }

  function buildIndex() {
    state.index = new Map();
    Object.keys(state.products).forEach(function (code) {
      state.index.set(norm(code), { code: code, name: state.products[code].name, price: state.products[code].price, lc: String(state.products[code].name).toLowerCase() });
    });
  }

  function findProduct(code) { return state.index.get(norm(code)) || null; }

  function setStatus(msg, cls) {
    var el = $("status");
    el.hidden = !msg;
    el.className = "status" + (cls ? " " + cls : "");
    el.textContent = msg || "";
  }

  // ---------- screens ----------
  function show(name) {
    ["sale", "settings"].forEach(function (id) { $(id).hidden = id !== name; });
    document.querySelectorAll("nav button").forEach(function (b) {
      b.classList.toggle("on", b.getAttribute("data-go") === name);
    });
  }

  function render() {
    var n = Object.keys(state.products).length;
    $("shopTitle").textContent = state.settings.shop || "Cashier";
    document.title = state.settings.shop || "Cashier";
    $("prodInfo").textContent = state.meta.updated
      ? n.toLocaleString("id-ID") + " products, refreshed " + new Date(state.meta.updated).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })
      : "No products yet. Open Settings and tap Refresh products.";
  }

  function fillSettings() {
    var s = state.settings;
    $("owner").value = s.owner; $("repo").value = s.repo; $("token").value = s.token;
    $("shop").value = s.shop; $("device").value = s.device; $("footer").value = s.footer;
  }

  function saveSettings() {
    var device = $("device").value.trim().toUpperCase();
    if (!/^[A-Z]$/.test(device)) { setStatus("Device letter must be one letter from A to Z.", "bad"); return false; }
    state.settings = {
      owner: $("owner").value.trim(), repo: $("repo").value.trim(), token: $("token").value.trim(),
      shop: $("shop").value.trim(), footer: $("footer").value.trim(), device: device
    };
    if (write(KEYS.settings, state.settings)) { setStatus("Settings saved.", "ok"); render(); return true; }
    return false;
  }

  // ---------- load products from GitHub ----------
  async function refreshProducts() {
    if (!saveSettings()) return;
    var s = state.settings;
    if (!s.owner || !s.repo || !s.token) { setStatus("Enter your GitHub username, repository and token first.", "bad"); return; }

    $("refresh").disabled = true;
    setStatus("Loading products...");
    try {
      var url = "https://api.github.com/repos/" + encodeURIComponent(s.owner) + "/" +
                encodeURIComponent(s.repo) + "/contents/products.json";
      var res = await fetch(url, {
        cache: "no-store",
        headers: {
          "Authorization": "Bearer " + s.token,
          "Accept": "application/vnd.github.raw+json",
          "X-GitHub-Api-Version": "2022-11-28"
        }
      });
      if (res.status === 401) throw new Error("GitHub rejected the token. It may be wrong or expired.");
      if (res.status === 403) throw new Error("Access denied. Check that the token has Contents permission, or wait a few minutes if you made many requests.");
      if (res.status === 404) throw new Error("products.json was not found. Check the username and repository name, and that the token has access to this repository.");
      if (!res.ok) throw new Error("GitHub returned an error (" + res.status + "). Try again in a moment.");

      var data = await res.json();
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("products.json is not in the expected format (barcode keys with name and price).");

      var clean = {}, skipped = 0;
      Object.keys(data).forEach(function (code) {
        var p = data[code];
        if (p && typeof p.name === "string" && typeof p.price === "number" && isFinite(p.price)) {
          clean[code] = { name: p.name, price: p.price };
        } else { skipped++; }
      });

      state.products = clean;
      state.meta = { updated: Date.now() };
      write(KEYS.products, clean);
      write(KEYS.meta, state.meta);
      buildIndex();
      render();
      var n = Object.keys(clean).length;
      setStatus("Loaded " + n + (n === 1 ? " product" : " products") + (skipped ? ". Skipped " + skipped + " with a missing name or price." : "."), "ok");
    } catch (err) {
      if (err instanceof TypeError) {
        var have = Object.keys(state.products).length;
        setStatus("No internet connection. " + (have ? "Still using the " + have + " saved products." : "No saved products yet."), "bad");
      } else {
        setStatus(err.message, "bad");
      }
    } finally {
      $("refresh").disabled = false;
    }
  }

  // ---------- sale: cart ----------
  var cart = read(KEYS.cart, []);
  if (!Array.isArray(cart)) cart = [];
  cart = cart.filter(function (r) { return r && r.code && typeof r.price === "number" && r.qty >= 1; });

  function saveCart() { write(KEYS.cart, cart); }

  function beep(ok) {
    try {
      beep.ctx = beep.ctx || new (window.AudioContext || window.webkitAudioContext)();
      var o = beep.ctx.createOscillator(), g = beep.ctx.createGain();
      o.frequency.value = ok ? 1000 : 250;
      g.gain.value = 0.08;
      o.connect(g); g.connect(beep.ctx.destination);
      o.start(); o.stop(beep.ctx.currentTime + (ok ? 0.07 : 0.25));
    } catch (e) {}
    if (!ok && navigator.vibrate) navigator.vibrate(200);
  }

  function addToCart(p) {
    var row = cart.find(function (r) { return r.code === p.code; });
    if (row) row.qty = Math.min(999, row.qty + 1);
    else cart.push({ code: p.code, name: p.name, price: p.price, qty: 1 });
    saveCart();
    renderCart(p.code);
    beep(true);
  }

  function renderCart(flashCode) {
    var list = $("cart"), total = 0, items = 0;
    list.innerHTML = "";
    cart.forEach(function (r) {
      total += r.price * r.qty;
      items += r.qty;
      var li = document.createElement("li");
      li.className = "line" + (r.code === flashCode ? " flash" : "");
      li.dataset.code = r.code;
      li.innerHTML = '<div class="info"><b></b><span></span></div>' +
        '<div class="qty"><button type="button" data-act="dec" aria-label="Less">-</button>' +
        '<input type="number" inputmode="numeric" min="1" max="999" aria-label="Quantity">' +
        '<button type="button" data-act="inc" aria-label="More">+</button></div>' +
        '<div class="sum"></div>' +
        '<button type="button" class="del" data-act="del" aria-label="Remove item">&times;</button>';
      li.querySelector("b").textContent = r.name;
      li.querySelector(".info span").textContent = money(r.price) + " each";
      li.querySelector("input").value = r.qty;
      li.querySelector(".sum").textContent = money(r.price * r.qty);
      list.appendChild(li);
      if (r.code === flashCode) li.scrollIntoView({ block: "nearest" });
    });
    $("empty").hidden = cart.length > 0;
    $("total").textContent = money(total);
    $("itemCount").textContent = items + (items === 1 ? " item" : " items");
    $("payBtn").disabled = true; // payment arrives in stage 4
    $("clearBtn").disabled = cart.length === 0;
  }

  function cartRow(el) {
    var code = el.closest("li").dataset.code;
    return cart.findIndex(function (r) { return r.code === code; });
  }

  $("cart").addEventListener("click", function (e) {
    var btn = e.target.closest("button[data-act]");
    if (!btn) return;
    var i = cartRow(btn);
    if (i < 0) return;
    var act = btn.dataset.act;
    if (act === "inc") cart[i].qty = Math.min(999, cart[i].qty + 1);
    if (act === "dec") cart[i].qty = Math.max(1, cart[i].qty - 1);
    if (act === "del") cart.splice(i, 1);
    saveCart();
    renderCart();
  });

  $("cart").addEventListener("change", function (e) {
    if (e.target.type !== "number") return;
    var i = cartRow(e.target);
    if (i < 0) return;
    var q = parseInt(e.target.value, 10);
    if (q >= 1 && q <= 999) cart[i].qty = q;
    saveCart();
    renderCart();
  });

  // Clearing a sale takes two taps so one slip does not wipe it.
  var clearTimer = null;
  $("clearBtn").addEventListener("click", function () {
    var b = this;
    if (b.dataset.armed) {
      clearTimeout(clearTimer);
      delete b.dataset.armed;
      b.textContent = "Clear";
      cart = [];
      saveCart();
      renderCart();
      return;
    }
    b.dataset.armed = "1";
    b.textContent = "Tap again";
    clearTimer = setTimeout(function () { delete b.dataset.armed; b.textContent = "Clear"; }, 3000);
  });

  // ---------- sale: scanning ----------
  function showScanMsg(msg) {
    var el = $("scanMsg");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showScanMsg.timer);
    showScanMsg.timer = setTimeout(function () { el.hidden = true; }, 5000);
  }

  function scan(code) {
    var p = findProduct(code);
    if (p) { $("scanMsg").hidden = true; addToCart(p); return; }
    beep(false);
    showScanMsg("Barcode " + code + " is not in the product list. Adding new products comes in the next stage.");
  }

  // A handheld scanner types a whole barcode within milliseconds and ends with Enter.
  // Keys more than 100 ms apart are treated as normal typing and ignored.
  var scanBuf = "", scanLast = 0;
  document.addEventListener("keydown", function (e) {
    if ($("sale").hidden) return;
    var tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Enter") {
      if (scanBuf.length >= 4) { e.preventDefault(); scan(scanBuf); }
      scanBuf = "";
      return;
    }
    if (e.key.length === 1 && /[0-9A-Za-z]/.test(e.key)) {
      var now = Date.now();
      if (now - scanLast > 100) scanBuf = "";
      scanBuf += e.key;
      scanLast = now;
    }
  });

  // ---------- sale: search by name or barcode ----------
  function searchProducts(q) {
    var tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    var digits = /^\d+$/.test(q) ? norm(q) : "";
    var out = [];
    state.index.forEach(function (p, key) {
      var byName = tokens.every(function (t) { return p.lc.indexOf(t) !== -1; });
      var byCode = digits && key.indexOf(digits) !== -1;
      if (byName || byCode) out.push(p);
    });
    out.sort(function (a, b) {
      var as = a.lc.indexOf(tokens[0]) === 0 ? 0 : 1, bs = b.lc.indexOf(tokens[0]) === 0 ? 0 : 1;
      return as - bs || a.lc.localeCompare(b.lc);
    });
    return out;
  }

  function clearSearch() {
    $("search").value = "";
    $("results").hidden = true;
    $("search").blur();
  }

  function renderResults() {
    var q = $("search").value.trim(), box = $("results");
    if (!q) { box.hidden = true; return; }
    var list = searchProducts(q);
    box.innerHTML = "";
    box.hidden = false;
    if (!list.length) {
      var none = document.createElement("div");
      none.className = "none";
      none.textContent = "No product matches " + q;
      box.appendChild(none);
      return;
    }
    list.slice(0, 30).forEach(function (p) {
      var b = document.createElement("button");
      b.type = "button";
      b.dataset.code = p.code;
      b.innerHTML = '<span class="n"></span><span class="p"></span>';
      b.querySelector(".n").textContent = p.name;
      b.querySelector(".p").textContent = money(p.price);
      box.appendChild(b);
    });
    if (list.length > 30) {
      var more = document.createElement("div");
      more.className = "more";
      more.textContent = (list.length - 30) + " more. Type more letters to narrow it down.";
      box.appendChild(more);
    }
  }

  $("search").addEventListener("input", renderResults);
  $("search").addEventListener("keydown", function (e) {
    if (e.key === "Escape") { clearSearch(); return; }
    if (e.key !== "Enter") return;
    var q = this.value.trim();
    if (!q) return;
    var exact = /^\d+$/.test(q) ? findProduct(q) : null;
    var list = exact ? [exact] : searchProducts(q);
    if (list.length === 1) { addToCart(list[0]); clearSearch(); }
    else if (!list.length && /^\d{4,}$/.test(q)) { clearSearch(); scan(q); }
  });
  $("results").addEventListener("click", function (e) {
    var btn = e.target.closest("button[data-code]");
    if (!btn) return;
    var p = findProduct(btn.dataset.code);
    if (p) { addToCart(p); clearSearch(); }
  });

  // ---------- start ----------
  document.querySelectorAll("nav button").forEach(function (b) {
    b.addEventListener("click", function () { show(b.getAttribute("data-go")); });
  });
  $("save").addEventListener("click", saveSettings);
  $("refresh").addEventListener("click", refreshProducts);
  $("showToken").addEventListener("click", function () {
    var t = $("token"), hidden = t.type === "password";
    t.type = hidden ? "text" : "password";
    this.textContent = hidden ? "Hide" : "Show";
  });

  // Ask the browser not to clear saved data when storage runs low.
  if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().catch(function () {}); }

  buildIndex();
  fillSettings();
  render();
  renderCart();
  show(state.settings.token ? "sale" : "settings");
})();
