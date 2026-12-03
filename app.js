(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var KEYS = { settings: "cashier.settings", products: "cashier.products", meta: "cashier.meta" };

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
      state.index.set(norm(code), { code: code, name: state.products[code].name, price: state.products[code].price });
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
    if (name === "sale") $("lookup").focus();
  }

  function render() {
    var n = Object.keys(state.products).length;
    $("shopTitle").textContent = state.settings.shop || "Cashier";
    document.title = state.settings.shop || "Cashier";
    $("count").textContent = n.toLocaleString("id-ID") + (n === 1 ? " product" : " products");
    $("updated").textContent = state.meta.updated
      ? "Last refreshed " + new Date(state.meta.updated).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })
      : "Not loaded yet. Open Settings and tap Refresh products.";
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

  // ---------- lookup test ----------
  function runLookup() {
    var code = $("lookup").value.trim();
    var box = $("lookupResult");
    if (!code) { box.hidden = true; return; }
    var p = findProduct(code);
    box.hidden = false;
    box.innerHTML = "";
    var b = document.createElement("b");
    if (p) {
      b.textContent = p.name;
      box.appendChild(b);
      box.appendChild(document.createTextNode(money(p.price) + "  (barcode " + p.code + ")"));
    } else {
      b.textContent = "Not found";
      box.appendChild(b);
      box.appendChild(document.createTextNode("No product with barcode " + code + ". Adding new products comes in a later stage."));
    }
  }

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
  $("lookup").addEventListener("input", runLookup);
  $("lookup").addEventListener("keydown", function (e) { if (e.key === "Enter") runLookup(); });

  // Ask the browser not to clear saved data when storage runs low.
  if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().catch(function () {}); }

  buildIndex();
  fillSettings();
  render();
  show(state.settings.token ? "sale" : "settings");
})();
